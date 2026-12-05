// Durable runs within one process; packages/nodes/test/durable-process.test.ts does the same with the process killed.
import { describe, it, expect, vi } from 'vitest'
import { createExecutionContext, ToolRegistry, type ExecutionContext } from './context'
import { FlowRuntime } from './runtime'
import { InMemoryAdapter } from './memory/in-memory'
import { FlowResumeError, FlowInterruptedError, loadFlowRun, pendingNodes, deleteFlowRun } from './checkpoint'
import { HITLTimeoutError } from './errors'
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

const chain = (...ids: string[]) => ids.slice(1).map((to, i) => ({ type: 'direct' as const, from: ids[i]!, to }))
const toolStep = (id: string) => ({ id, type: 'tool_invoke', tool_id: id, output_map: { result: id } })
const flow = (steps: ({ id: string } & Record<string, unknown>)[], extra: object = {}) => ({
  spec_version: '1.0.0',
  id: 'ff',
  nodes: [{ id: 'input', type: 'input' }, ...steps, { id: 'output', type: 'output' }],
  edges: chain('input', ...steps.map((s) => s.id), 'output'),
  ...extra,
})

function setup(store = disk(), extra: Partial<Parameters<typeof createExecutionContext>[0]> = {}) {
  const ran: string[] = []
  const fail = new Set<string>()
  const tools = new ToolRegistry()
  for (const name of ['a', 'b', 'c']) {
    tools.register(name, {
      name,
      execute: async () => {
        ran.push(name)
        if (fail.has(name)) throw new Error(`${name} broke`)
        return `${name} done`
      },
    })
  }
  const context = (): ExecutionContext => createExecutionContext({ llmClient: llm, toolRegistry: tools, checkpoint: { store, runId: 'r' }, ...extra })
  return { store, ran, fail, context }
}

describe('durable runs', () => {
  it('stores the run and does not start it twice', async () => {
    const { store, context, ran } = setup()
    const spec = flow([toolStep('a')])
    await new FlowRuntime().execute(spec, {}, context())
    expect(await loadFlowRun(store, 'r')).toMatchObject({ status: 'completed', flowId: 'ff' })
    await expect(new FlowRuntime().execute(spec, {}, context())).rejects.toThrow('already stored')
    expect((await new FlowRuntime().resumeRun(spec, context())).get('a')).toBe('a done')
    expect(ran).toEqual(['a'])
    await deleteFlowRun(store, 'r')
    await expect(new FlowRuntime().resumeRun(spec, context())).rejects.toThrow('no stored run')
  })

  it('carries on after a failure without repeating what was done, and asks about the node that failed', async () => {
    const { store, context, ran, fail } = setup()
    const spec = flow([toolStep('a'), toolStep('b'), toolStep('c')])
    fail.add('b')
    await expect(new FlowRuntime().execute(spec, {}, context())).rejects.toThrow('node "b"')
    const record = (await loadFlowRun(store, 'r'))!
    expect(record).toMatchObject({ status: 'failed', error: expect.stringContaining('b broke') })
    expect(pendingNodes(record)).toMatchObject([{ path: 'b', phase: 'running' }])

    fail.clear()
    await expect(new FlowRuntime().resumeRun(spec, context())).rejects.toThrow(FlowInterruptedError)
    await expect(new FlowRuntime().resumeRun(spec, context(), { interrupted: { c: { action: 'rerun' } } })).rejects.toThrow('waiting for a decision at "c"')
    expect(ran).toEqual(['a', 'b'])

    const state = await new FlowRuntime().resumeRun(spec, context(), { interrupted: { b: { action: 'rerun' } } })
    expect(ran).toEqual(['a', 'b', 'b', 'c'])
    expect(state.toJSON()).toMatchObject({ a: 'a done', b: 'b done', c: 'c done' })
  })

  it('asks about every interrupted branch before running anything', async () => {
    const { context, ran, fail } = setup()
    const spec = {
      spec_version: '1.0.0',
      id: 'ff',
      nodes: [{ id: 'input', type: 'input' }, { id: 'fork', type: 'parallel_fork', targets: ['a', 'b'] }, toolStep('a'), toolStep('b'), { id: 'join', type: 'parallel_join' }, { id: 'output', type: 'output' }],
      edges: [...chain('input', 'fork', 'a', 'join', 'output'), ...chain('fork', 'b', 'join')],
    }
    fail.add('a').add('b')
    await expect(new FlowRuntime().execute(spec, {}, context())).rejects.toThrow()
    const error = await new FlowRuntime().resumeRun(spec, context()).catch((e: FlowInterruptedError) => e)
    expect((error as FlowInterruptedError).interrupted.map((n) => n.path).sort()).toEqual(['a', 'b'])
    fail.clear()
    const state = await new FlowRuntime().resumeRun(spec, context(), { interrupted: { a: { action: 'rerun' }, b: { action: 'completed', stateUpdate: { b: 'by hand' } } } })
    expect(state.toJSON()).toMatchObject({ a: 'a done', b: 'by hand' })
    expect(ran.sort()).toEqual(['a', 'a', 'b'])
  })

  it('runs a safe node again without asking', async () => {
    const store = disk()
    let broken = true
    const model: ILLMClient = {
      ...llm,
      async *callChat() {
        if (broken) throw new Error('model down')
        yield 'answer'
      },
    }
    const context = () => createExecutionContext({ llmClient: model, checkpoint: { store, runId: 'r' } })
    const spec = flow([{ id: 'ask', type: 'llm_call', prompt_template: 'q', output_key: 'a' }])
    await expect(new FlowRuntime().execute(spec, {}, context())).rejects.toThrow()
    broken = false
    expect((await new FlowRuntime().resumeRun(spec, context())).get('a')).toBe('answer')
  })

  it('refuses a changed flow and a changed subflow', async () => {
    const inner = flow([toolStep('a')], { id: 'inner' })
    const subgraphRegistry = new Map<string, unknown>([['inner', inner]])
    const { context, fail, ran } = setup(disk(), { subgraphRegistry })
    const spec = flow([{ id: 'sub', type: 'subgraph', flow_ref: 'inner' }])
    fail.add('a')
    await expect(new FlowRuntime().execute(spec, {}, context())).rejects.toThrow()
    await expect(new FlowRuntime().resumeRun(flow([{ id: 'sub', type: 'subgraph', flow_ref: 'inner' }, toolStep('b')]), context())).rejects.toThrow('the flow changed')
    subgraphRegistry.set('inner', flow([toolStep('c')], { id: 'inner' }))
    await expect(new FlowRuntime().resumeRun(spec, context())).rejects.toThrow('subflow "inner" changed')
    expect(ran).toEqual(['a'])
  })

  it('refuses a memory store that would be lost, before anything runs', async () => {
    const { context, ran } = setup()
    const spec = flow([toolStep('a')], { memory_stores: { notes: { backend: 'in_memory' } } })
    await expect(new FlowRuntime().execute(spec, {}, context())).rejects.toThrow('cannot keep memory store "notes"')
    expect(ran).toEqual([])
  })

  it('does not run a node whose start could not be stored', async () => {
    const store = disk()
    let writes = 0
    const set = store.set
    store.set = async (key, value) => {
      if (++writes > 2) throw new Error('disk full')
      return set(key, value)
    }
    const { context, ran } = setup(store)
    await expect(new FlowRuntime().execute(flow([toolStep('a')]), {}, context())).rejects.toThrow('disk full')
    expect(ran).toEqual([])
  })

  it('reads the record before the last write when that one is torn', async () => {
    const { store, context } = setup()
    await new FlowRuntime().execute(flow([toolStep('a')]), {}, context())
    const slots = await Promise.all(['flowrun:r:0', 'flowrun:r:1'].map(async (key) => ({ key, slot: (await store.get(key)) as { seq: number } })))
    await store.delete(slots.sort((x, y) => y.slot.seq - x.slot.seq)[0]!.key)
    expect(await loadFlowRun(store, 'r')).toMatchObject({ status: 'running', root: { done: true } })
  })

  it('refuses a second run of the same stored run while one is going', async () => {
    const { context } = setup()
    const spec = flow([{ id: 'wait', type: 'hitl_breakpoint' }])
    const runtime = new FlowRuntime()
    const ctx = context()
    const paused = new Promise((resolve) => ctx.eventBus.subscribe('flow:paused', resolve))
    const running = runtime.execute(spec, {}, ctx)
    await paused
    await expect(new FlowRuntime().resumeRun(spec, context())).rejects.toThrow(FlowResumeError)
    runtime.resume('wait', {})
    await running
  })

  it('counts a breakpoint timeout from when it was first reached', async () => {
    vi.useFakeTimers({ now: 0 })
    try {
      const store = disk()
      const spec = flow([{ id: 'wait', type: 'hitl_breakpoint', timeout_seconds: 60 }])
      const context = (signal = new AbortController()) => createExecutionContext({ llmClient: llm, checkpoint: { store, runId: 'r' }, abortController: signal })
      const first = context()
      const failed = new FlowRuntime().execute(spec, {}, first).catch((e: unknown) => e)
      await vi.advanceTimersByTimeAsync(61_000)
      expect(await failed).toBeInstanceOf(HITLTimeoutError)

      const again = context()
      const pauses = vi.fn()
      again.eventBus.subscribe('flow:paused', pauses)
      await expect(new FlowRuntime().resumeRun(spec, again)).rejects.toThrow(HITLTimeoutError)
      expect(pauses).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('resumes a breakpoint inside a subgraph by its path', async () => {
    const inner = flow([{ id: 'wait', type: 'hitl_breakpoint', output_key: 'answer' }], { id: 'inner' })
    const context = createExecutionContext({ llmClient: llm, subgraphRegistry: new Map([['inner', inner]]) })
    const runtime = new FlowRuntime()
    context.eventBus.subscribe('flow:paused', (e) => queueMicrotask(() => runtime.resume(e.nodeId, 'yes')))
    const state = await runtime.execute(flow([{ id: 'sub', type: 'subgraph', flow_ref: 'inner', output_map: { answer: 'answer' } }]), {}, context)
    expect(state.get('answer')).toBe('yes')
  })

  it('does not repeat the effects inside a subgraph when the subgraph node fails on a network error', async () => {
    const inner = flow([toolStep('a'), { id: 'ask', type: 'llm_call', prompt_template: 'q' }], { id: 'inner' })
    const { ran, context } = setup(disk(), { subgraphRegistry: new Map([['inner', inner]]), retryConfig: { delayBaseMs: 0 } })
    const down: ILLMClient = {
      ...llm,
      async *callChat() {
        throw Object.assign(new Error('rate limited'), { status: 429 })
      },
    }
    await expect(new FlowRuntime().execute(flow([{ id: 'sub', type: 'subgraph', flow_ref: 'inner' }]), {}, { ...context(), llmClient: down })).rejects.toThrow()
    expect(ran).toEqual(['a'])
  })

  it('runs a join of branches that forked again inside a branch', async () => {
    const { context } = setup()
    const spec = {
      spec_version: '1.0.0',
      id: 'ff',
      nodes: [
        { id: 'input', type: 'input' },
        { id: 'fork', type: 'parallel_fork', targets: ['inner', 'c'] },
        { id: 'inner', type: 'parallel_fork', targets: ['a', 'b'] },
        toolStep('a'),
        toolStep('b'),
        toolStep('c'),
        { id: 'inner_join', type: 'parallel_join' },
        { id: 'join', type: 'parallel_join' },
        { id: 'output', type: 'output' },
      ],
      edges: [
        ...chain('input', 'fork', 'inner', 'a', 'inner_join', 'join', 'output'),
        ...chain('inner', 'b', 'inner_join'),
        ...chain('fork', 'c', 'join'),
      ],
    }
    const state = await new FlowRuntime().execute(spec, {}, context())
    expect(state.toJSON()).toMatchObject({ a: 'a done', b: 'b done', c: 'c done' })
  })

  it('stores nothing more once a run has failed, so a branch finishing late stays "may have run"', async () => {
    const { store, context } = setup()
    let finish!: () => void
    const slow = new Promise<void>((resolve) => (finish = resolve))
    const ctx = context()
    ctx.toolRegistry.register('b', { name: 'b', execute: () => slow })
    ctx.toolRegistry.register('a', {
      name: 'a',
      execute: async () => {
        await new Promise((resolve) => setTimeout(resolve, 5))
        throw new Error('a broke')
      },
    })
    const spec = {
      spec_version: '1.0.0',
      id: 'ff',
      nodes: [{ id: 'input', type: 'input' }, { id: 'fork', type: 'parallel_fork', targets: ['a', 'b'] }, toolStep('a'), toolStep('b'), { id: 'join', type: 'parallel_join' }, { id: 'output', type: 'output' }],
      edges: [...chain('input', 'fork', 'a', 'join', 'output'), ...chain('fork', 'b', 'join')],
    }
    await expect(new FlowRuntime().execute(spec, {}, ctx)).rejects.toThrow('node "a"')
    const stored = await loadFlowRun(store, 'r')
    finish()
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(await loadFlowRun(store, 'r')).toEqual(stored)
    expect(pendingNodes(stored!).map((n) => n.path).sort()).toEqual(['a', 'b'])
  })

  it('keeps asking about a node that may have run, also after a rerun that stopped before it', async () => {
    const store = disk()
    const tools = new ToolRegistry()
    let answer = true
    let broken = true
    const send = vi.fn(async () => {
      if (broken) throw new Error('connection lost')
      return 'sent'
    })
    tools.register('send', { name: 'send', approval: 'required', execute: send })
    const context = () =>
      createExecutionContext({ llmClient: llm, toolRegistry: tools, toolPolicy: { approve: async () => answer }, checkpoint: { store, runId: 'r' } })
    const spec = flow([toolStep('send')])
    await expect(new FlowRuntime().execute(spec, {}, context())).rejects.toThrow()

    answer = false
    await expect(new FlowRuntime().resumeRun(spec, context(), { interrupted: { send: { action: 'rerun' } } })).rejects.toThrow()
    await expect(new FlowRuntime().resumeRun(spec, context())).rejects.toThrow(FlowInterruptedError)
    const state = await new FlowRuntime().resumeRun(spec, context(), { interrupted: { send: { action: 'completed', stateUpdate: { send: 'by hand' } } } })
    expect(state.get('send')).toBe('by hand')
    expect(send).toHaveBeenCalledTimes(1)
  })
})
