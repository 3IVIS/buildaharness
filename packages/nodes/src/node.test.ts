// What defineNode applies around a node's own code, whoever calls it.
import { describe, it, expect, vi } from 'vitest'
import { z } from 'zod'
import { createExecutionContext, FlowRuntime } from '@buildaharness/runtime'
import { createNodeHost, createRegistry, defineNode, NodeError, renderPrompt, resolveSettings } from './index'
import type { NodeDeclaration, Setting } from './contract'
import { fakePorts, record, replay, runNode, scriptedModel } from './testkit'

const support = { langgraph: 'missing', crewai: 'missing', mastra: 'missing', microsoft_agent_framework: 'missing' } as const
const base: Omit<NodeDeclaration, 'id'> = {
  version: 1,
  description: 'test node',
  kind: 'code',
  effects: { level: 'none', network: [], storage: [] },
  approval: 'none',
  budget: { modelCalls: 0, timeMs: 1000 },
  events: [],
  support: { ...support },
}
const io = { input: z.object({ text: z.string() }), output: z.object({ text: z.string() }) }

const judge = defineNode({
  ...base,
  ...io,
  id: 'test.judge',
  kind: 'model',
  budget: { modelCalls: 1, timeMs: 1000 },
  prompts: { system: { version: 1, text: 'Judge the text.{{extra}}', slots: ['extra'] } },
  settings: { model: { type: 'string', default: 'small', description: 'model to ask', changedBy: ['user', 'operator'] } },
  trust: { text: 'untrusted_external_content' },
  failure: 'closed',
  ports: ['model'],
  run: async ({ text }, { ports, prompt, settings }) => ({
    text: await ports.model.callChatSync([{ role: 'system', content: prompt('system') }, { role: 'user', content: text }], { model: String(settings.model) }),
  }),
})

const failing = (failure: 'open' | 'ask') =>
  defineNode({
    ...base,
    ...io,
    id: `test.${failure}`,
    failure,
    fallback: ({ text }) => ({ text: `fallback for ${text}` }),
    ports: [],
    run: async () => {
      throw new Error('boom')
    },
  })

const send = (run: () => void) =>
  defineNode({
    ...base,
    ...io,
    id: 'test.send',
    effects: { level: 'irreversible', network: ['mail.example'], storage: [] },
    approval: 'required',
    failure: 'open',
    fallback: () => ({ text: 'fallback' }),
    ports: [],
    run: async (input) => {
      run()
      return input
    },
  })

describe('input, output, ports and events', () => {
  it('refuses input and config that do not fit, and a missing port', async () => {
    await expect(judge({ text: 1 } as never)).rejects.toThrow('test.judge@1: input is not what the node declares (text:')
    await expect(judge({ text: 'a' })).rejects.toThrow('needs port(s) model, which were not supplied')
  })

  it('treats a wrong output as a failure and gives a node only its declared ports', async () => {
    const seen: string[][] = []
    const bad = defineNode({
      ...base,
      ...io,
      id: 'test.bad',
      failure: 'closed',
      ports: ['clock'],
      run: async (_input, { ports }) => {
        seen.push(Object.keys(ports))
        return {} as { text: string }
      },
    })
    await expect(bad({ text: 'a' }, { ports: fakePorts() })).rejects.toMatchObject({ code: 'output' })
    expect(seen).toEqual([['clock']])
  })

  it('refuses an event type the node did not declare', async () => {
    const quiet = defineNode({ ...base, ...io, id: 'test.quiet', failure: 'closed', ports: [], run: async (input, { emit }) => (emit('progress', 'x'), input) })
    await expect(quiet({ text: 'a' })).rejects.toThrow('does not declare "progress" events')
  })
})

describe('approval is applied by the node', () => {
  it('does not run without a yes, even when the node fails open', async () => {
    const run = vi.fn()
    const node = send(run)
    await expect(node({ text: 'a' })).rejects.toThrow('needs approval, and nothing here can give it')
    await expect(node({ text: 'a' }, { approve: async () => false })).rejects.toThrow('not approved')
    expect(run).not.toHaveBeenCalled()
    await node({ text: 'a' }, { approve: async () => true })
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('holds when a flow calls it', async () => {
    const run = vi.fn()
    const spec = {
      spec_version: '1.0.0',
      id: 'send-flow',
      nodes: [
        { id: 'input', type: 'input', output_schema: { type: 'object', properties: { text: { type: 'string' } } } },
        { id: 'send', type: 'registered_node', node_id: 'test.send', node_version: 1, input_map: { text: '$.state.text' } },
        { id: 'output', type: 'output' },
      ],
      edges: [
        { type: 'direct', from: 'input', to: 'send' },
        { type: 'direct', from: 'send', to: 'output' },
      ],
    }
    const context = createExecutionContext({ llmClient: scriptedModel([]), nodes: createNodeHost(createRegistry([send(run)])) })
    await expect(new FlowRuntime().execute(spec, { text: 'a' }, context)).rejects.toMatchObject({ cause: expect.objectContaining({ code: 'approval' }) })
    expect(run).not.toHaveBeenCalled()
  })
})

describe('failure, budget and stop', () => {
  it('fails open with the fallback and says so', async () => {
    const { output, events } = await runNode(failing('open'), { text: 'a' })
    expect(output).toEqual({ text: 'fallback for a' })
    expect(events).toEqual([{ type: 'trace', data: { node: 'test.open@1', fallback: true, error: 'boom' } }])
  })

  it('asks: yes takes the fallback, no or nobody to ask throws', async () => {
    const node = failing('ask')
    await expect(node({ text: 'a' }, { ask: async () => true })).resolves.toEqual({ text: 'fallback for a' })
    await expect(node({ text: 'a' }, { ask: async () => false })).rejects.toThrow('boom')
    await expect(node({ text: 'a' })).rejects.toThrow('boom')
  })

  it('stops a run that takes too long, and does not treat a caller’s stop as a failure', async () => {
    const slow = defineNode({
      ...base,
      ...io,
      id: 'test.slow',
      budget: { modelCalls: 0, timeMs: 5 },
      failure: 'open',
      fallback: () => ({ text: 'fallback' }),
      ports: [],
      run: () => new Promise<{ text: string }>(() => {}),
    })
    const { output, events } = await runNode(slow, { text: 'a' })
    expect(output).toEqual({ text: 'fallback' })
    expect(events[0]?.data).toMatchObject({ error: 'test.slow@1: took longer than its 5 ms' })

    const controller = new AbortController()
    const running = slow({ text: 'a' }, { signal: controller.signal })
    controller.abort(new Error('stopped'))
    await expect(running).rejects.toThrow('stopped')
  })

  it('allows only the model calls the budget names', async () => {
    const twice = defineNode({
      ...base,
      ...io,
      id: 'test.twice',
      budget: { modelCalls: 1, timeMs: 1000 },
      failure: 'closed',
      ports: ['model'],
      run: async (input, { ports }) => {
        await ports.model.callChatSync([])
        await ports.model.callChatSync([])
        return input
      },
    })
    const model = scriptedModel(['a', 'b'])
    await expect(twice({ text: 'a' }, { ports: { model } })).rejects.toBeInstanceOf(NodeError)
    expect(model.calls).toHaveLength(1)
  })
})

describe('prompts and settings', () => {
  const prompt = { version: 1, text: 'One.{{a}}\nTwo.{{b}}', slots: ['a', 'b'] }

  it('leaves an empty slot byte for byte unchanged and does not expand a fragment', () => {
    expect(renderPrompt(prompt)).toBe('One.\nTwo.')
    expect(renderPrompt(prompt, { a: ' {{b}}' })).toBe('One. {{b}}\nTwo.')
  })

  it('puts adopted fragments in, and refuses one that has no slot', async () => {
    const model = scriptedModel(['ok'])
    await judge({ text: 'a' }, { ports: { model }, fragments: { extra: ' Be brief.' } })
    expect(model.calls[0]?.messages[0]?.content).toBe('Judge the text. Be brief.')
    await expect(judge({ text: 'a' }, { ports: { model }, fragments: { nope: 'x' } })).rejects.toThrow('no prompt has a slot "nope"')
  })

  const declared: Record<string, Setting> = {
    enabled: { type: 'boolean', default: true, description: 'on', changedBy: ['user', 'operator'], floor: true },
    depth: { type: 'number', default: 1, description: 'depth', changedBy: ['user', 'operator', 'advisor'], choices: [1, 2, 3] },
  }

  it('lets the operator win over the user over the advisor', () => {
    expect(resolveSettings(declared)).toEqual({ enabled: true, depth: 1 })
    expect(resolveSettings(declared, { advisor: { depth: 2 } })).toMatchObject({ depth: 2 })
    expect(resolveSettings(declared, { operator: { depth: 1 }, user: { depth: 3 }, advisor: { depth: 2 } })).toMatchObject({ depth: 1 })
  })

  it('refuses an owner or value that is not allowed', () => {
    expect(() => resolveSettings(declared, { advisor: { enabled: false } })).toThrow('may not be changed by the advisor')
    expect(() => resolveSettings(declared, { user: { depth: 4 } })).toThrow('must be one of 1, 2, 3')
    expect(() => resolveSettings(declared, { user: { other: 1 } })).toThrow('unknown setting "other"')
  })

  it('refuses a declaration that contradicts itself', () => {
    const node = { ...base, ...io, id: 'test.x', failure: 'closed' as const, ports: [], run: async (i: { text: string }) => i }
    expect(() => defineNode({ ...node, settings: { f: { ...declared.enabled!, changedBy: ['advisor'] } } })).toThrow('is a floor')
    expect(() => defineNode({ ...node, kind: 'model' })).toThrow('a model node needs the model port')
    expect(() => defineNode({ ...node, failure: undefined as never })).toThrow('failure must be stated')
  })
})

describe('record and replay', () => {
  it('runs again from a recording without the model', async () => {
    const recording = await record(judge, { text: 'a' }, { ports: { model: scriptedModel(['fine']) } })
    expect(recording.modelCalls).toHaveLength(1)
    await expect(replay(judge, JSON.parse(JSON.stringify(recording)))).resolves.toMatchObject({ output: { text: 'fine' } })
  })

  it('fails when the node now asks something else', async () => {
    const recording = await record(judge, { text: 'a' }, { ports: { model: scriptedModel(['fine']) } })
    await expect(replay(judge, recording, { fragments: { extra: ' New.' } })).rejects.toThrow('model call 1 differs')
  })
})
