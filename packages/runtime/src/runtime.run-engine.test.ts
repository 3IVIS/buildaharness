// What a host needs from FlowRuntime to use it as a run engine for repeated work, on a neutral example: a library
// that looks a book up, asks the librarian, then sends an overdue notice.
import { describe, it, expect } from 'vitest'
import { createExecutionContext, ToolRegistry, type ExecutionContext } from './context'
import { FlowRuntime } from './runtime'
import { InMemoryAdapter } from './memory/in-memory'
import { loadFlowRun, pendingNodes, FlowPausedError, FlowInterruptedError } from './checkpoint'
import { BudgetMeter } from './budget'
import { TraceLog } from './trace'
import type { ILLMClient } from './llm-client'
import type { MemoryAdapter } from './memory/adapter'

const llm: ILLMClient = {
  async *callChat() {
    yield 'x'
  },
  callChatSync: async () => 'x',
  callChatStructured: async () => ({ content: 'x' }),
}

// keeps copies, as a store on disk would
const disk = (): MemoryAdapter => {
  const inner = new InMemoryAdapter()
  return {
    get: async (key) => {
      const text = (await inner.get(key)) as string | undefined
      return text === undefined ? undefined : JSON.parse(text)
    },
    set: (key, value) => inner.set(key, JSON.stringify(value)),
    search: async () => [],
    delete: (key) => inner.delete(key),
  }
}

const tool = (id: string) => ({ id, type: 'tool_invoke', tool_id: id, output_map: { result: id } })
const ask = (id: string, extra: object = {}) => ({ id, type: 'hitl_breakpoint', prompt: `Send? {{lookup}}`, output_key: id, ...extra })
const line = (...ids: string[]) => ids.slice(1).map((to, i) => ({ type: 'direct' as const, from: ids[i]!, to }))
const flow = (steps: ({ id: string } & Record<string, unknown>)[], edges?: object[]) => ({
  spec_version: '1.0.0',
  id: 'overdue',
  nodes: [{ id: 'input', type: 'input' }, ...steps, { id: 'output', type: 'output' }],
  edges: edges ?? line('input', ...steps.map((s) => s.id), 'output'),
})
const basic = flow([tool('lookup'), ask('approve'), tool('send')])

function setup(extra: Partial<Parameters<typeof createExecutionContext>[0]> = {}) {
  const store = disk()
  const ran: string[] = []
  const hooks: Record<string, () => unknown> = {}
  const tools = new ToolRegistry()
  for (const name of ['lookup', 'send', 'other']) {
    tools.register(name, {
      name,
      execute: async () => {
        ran.push(name)
        await hooks[name]?.()
        return `${name} done`
      },
    })
  }
  const context = (more: Partial<Parameters<typeof createExecutionContext>[0]> = {}): ExecutionContext & { abortController: AbortController } =>
    createExecutionContext({ llmClient: llm, toolRegistry: tools, checkpoint: { store, runId: 'r' }, breakpoints: 'suspend', ...extra, ...more })
  return { store, ran, hooks, context }
}

const pause = async (run: Promise<unknown>): Promise<FlowPausedError> => {
  const error = await run.then(() => undefined, (e: unknown) => e)
  expect(error).toBeInstanceOf(FlowPausedError)
  return error as FlowPausedError
}

describe('stopping at a breakpoint as stored state', () => {
  it('ends the run, keeps what is asked, and carries on elsewhere with the answer', async () => {
    const { store, ran, context } = setup()
    const error = await pause(new FlowRuntime().execute(basic, {}, context()))
    expect(error.paused).toEqual([{ path: 'approve', prompt: 'Send? lookup done', resumeSchema: {} }])
    const record = (await loadFlowRun(store, 'r'))!
    expect(record).toMatchObject({ status: 'paused', paused: error.paused })
    expect(pendingNodes(record)).toMatchObject([{ path: 'approve', phase: 'awaiting_approval' }])
    expect(ran).toEqual(['lookup'])

    const state = await new FlowRuntime().resumeRun(basic, context(), { answers: { approve: 'yes' } })
    expect(state.get('approve')).toBe('yes')
    expect(ran).toEqual(['lookup', 'send'])
    expect(await loadFlowRun(store, 'r')).not.toHaveProperty('paused')
  })

  it('asks again without an answer, and refuses a wrong path or a bad answer before anything runs', async () => {
    const { store, ran, context } = setup()
    const spec = flow([tool('lookup'), ask('approve', { resume_schema: { required: ['ok'] } }), tool('send')])
    await pause(new FlowRuntime().execute(spec, {}, context()))
    await pause(new FlowRuntime().resumeRun(spec, context()))
    await expect(new FlowRuntime().resumeRun(spec, context(), { answers: { send: 'yes' } })).rejects.toThrow('No breakpoint is waiting')
    await expect(new FlowRuntime().resumeRun(spec, context(), { answers: { approve: {} } })).rejects.toThrow('missing required field')
    expect((await loadFlowRun(store, 'r'))!.status).toBe('paused')
    expect(ran).toEqual(['lookup'])
  })

  it('lets the other branch of a fork finish, once', async () => {
    const { ran, hooks, context } = setup()
    hooks.other = () => new Promise((resolve) => setTimeout(resolve, 10))
    const spec = flow(
      [{ id: 'fork', type: 'parallel_fork', targets: ['approve', 'other'] }, ask('approve'), tool('other'), { id: 'join', type: 'parallel_join', merge_strategy: 'merge_dict' }],
      [...line('input', 'fork'), ...line('fork', 'approve', 'join'), ...line('fork', 'other', 'join'), ...line('join', 'output')],
    )
    await pause(new FlowRuntime().execute(spec, {}, context()))
    await new FlowRuntime().resumeRun(spec, context(), { answers: { approve: 'yes' } })
    expect(ran).toEqual(['other'])
  })

  it('pauses inside a subflow and is answered by path', async () => {
    const inner = flow([ask('approve')])
    const spec = flow([{ id: 'sub', type: 'subgraph', flow_ref: 'inner' }, tool('send')])
    const { ran, context } = setup({ subgraphRegistry: new Map([['inner', inner]]) })
    const error = await pause(new FlowRuntime().execute(spec, {}, context()))
    expect(error.paused[0]!.path).toBe('sub/approve')
    await new FlowRuntime().resumeRun(spec, context(), { answers: { 'sub/approve': 'yes' } })
    expect(ran).toEqual(['send'])
  })

  it('refuses to suspend without a checkpoint', async () => {
    const { context } = setup()
    await expect(new FlowRuntime().execute(basic, {}, context({ checkpoint: undefined }))).rejects.toThrow('needs a context with a checkpoint')
  })
})

describe('the claim port', () => {
  it('lets one holder at a time run a stored run, and gives it back', async () => {
    const held = new Set<string>()
    const { store, ran, context } = setup()
    const checkpoint = {
      store,
      runId: 'r',
      claim: async (id: string) => (held.has(id) ? null : (held.add(id), () => void held.delete(id))),
    }
    await pause(new FlowRuntime().execute(basic, {}, context({ checkpoint })))
    expect(held.size).toBe(0)
    held.add('r') // another process
    await expect(new FlowRuntime().resumeRun(basic, context({ checkpoint }), { answers: { approve: 'yes' } })).rejects.toThrow('elsewhere')
    expect(ran).toEqual(['lookup'])
    held.clear()
    await new FlowRuntime().resumeRun(basic, context({ checkpoint }), { answers: { approve: 'yes' } })
    expect(ran).toEqual(['lookup', 'send'])
    expect(held.size).toBe(0)
  })
})

describe('the rest of what a run engine needs', () => {
  it('runs a step only when its guard holds', async () => {
    for (const [wanted, sent] of [['lookup done', ['lookup', 'send']], ['no', ['lookup']]] as const) {
      const { ran, context } = setup()
      const spec = flow(
        [tool('lookup'), { id: 'if', type: 'condition', branches: [{ condition: { type: 'expr', expr: `$.state.lookup == '${wanted}'` }, target: 'send' }], default_target: 'output' }, tool('send')],
        [...line('input', 'lookup', 'if'), ...line('if', 'send', 'output'), ...line('if', 'output')],
      )
      await new FlowRuntime().execute(spec, {}, context())
      expect(ran).toEqual(sent)
    }
  })

  it('records each node, and a pause as no outcome', async () => {
    const log = new TraceLog()
    const { context } = setup({ trace: log })
    await pause(new FlowRuntime().execute(basic, {}, context()))
    expect(log.list().map((t) => t.nodeId)).toEqual(['input', 'lookup'])
    await new FlowRuntime().resumeRun(basic, context(), { answers: { approve: 'yes' } })
    expect(log.list().map((t) => t.nodeId)).toEqual(['input', 'lookup', 'approve', 'send', 'output'])
  })

  it('stops between steps, and keeps the finished step as done', async () => {
    const { store, ran, hooks, context } = setup()
    const first = context()
    hooks.lookup = () => first.abortController.abort()
    await expect(new FlowRuntime().execute(flow([tool('lookup'), tool('send')]), {}, first)).rejects.toThrow()
    expect(ran).toEqual(['lookup'])
    expect((await loadFlowRun(store, 'r'))!.root.next).toBe('send')
  })

  it('ends a run that passes its time limit', async () => {
    const { ran, hooks, context } = setup()
    hooks.lookup = () => new Promise(() => {})
    const budget = new BudgetMeter({ scope: 'run', limits: { timeMs: 30 } })
    budget.start()
    await expect(new FlowRuntime().execute(flow([tool('lookup'), tool('send')]), {}, context({ budget }))).rejects.toThrow('budget of 30 ms')
    expect(ran).toEqual(['lookup'])
  })

  it('does not send again after dying in or after the send', async () => {
    const spec = flow([tool('send'), ask('approve')])
    // died after: the send is stored as done
    const after = setup()
    await pause(new FlowRuntime().execute(spec, {}, after.context()))
    await new FlowRuntime().resumeRun(spec, after.context(), { answers: { approve: 'yes' } })
    expect(after.ran).toEqual(['send'])
    // died in it: not run again unasked
    const during = setup()
    let inside!: () => void
    const reached = new Promise<void>((resolve) => (inside = resolve))
    during.hooks.send = () => (inside(), new Promise(() => {}))
    void new FlowRuntime().execute(spec, {}, during.context()).catch(() => {})
    await reached
    // a second process: its own view of the same store
    const copy: MemoryAdapter = { ...during.store }
    await expect(new FlowRuntime().resumeRun(spec, during.context({ checkpoint: { store: copy, runId: 'r' } }))).rejects.toBeInstanceOf(FlowInterruptedError)
    expect(during.ran).toEqual(['send'])
  })
})
