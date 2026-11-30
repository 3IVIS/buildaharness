import { describe, it, expect } from 'vitest'
import { BudgetMeter } from './budget'
import { createExecutionContext } from './context'
import type { ILLMClient } from './llm-client'
import type { NodeHost } from './node-host'
import { FlowRuntime } from './runtime'
import { TraceLog } from './trace'

const SECRET = 'Dear Ada, the account number is 4471-9920'

const model: ILLMClient = {
  async *callChat(_m, o) {
    o?.onUsage?.({ inputTokens: 12, outputTokens: 3, costUsd: 0.25 })
    yield `reply quoting ${SECRET}`
  },
  callChatSync: async () => '',
  callChatStructured: async () => ({ content: '' }),
}

const flow = (nodes: Record<string, unknown>[]) => {
  const all = [{ id: 'input', type: 'input' }, ...nodes, { id: 'output', type: 'output' }] as { id: string }[]
  return { spec_version: '1.0.0', id: 'trace-flow', nodes: all, edges: all.slice(1).map((n, i) => ({ type: 'direct', from: all[i].id, to: n.id })) }
}
const summarise = { id: 'summarise', type: 'llm_call', model: 'small', system_prompt: 'Summarise {{$.state.subject}}.', prompt_template: '{{$.state.mail}}', output_key: 'summary' }

async function traced(nodes: Record<string, unknown>[], over: Partial<Parameters<typeof createExecutionContext>[0]> = {}, data: Record<string, unknown> = { mail: SECRET, subject: 'bank' }) {
  const trace = new TraceLog()
  const context = createExecutionContext({ llmClient: model, trace, ...over })
  const error = await new FlowRuntime().execute(flow(nodes), data, context).then(() => undefined, (e: unknown) => e)
  return { trace, error }
}

describe('one trace per node run', () => {
  it('records inputs by reference, the model, tokens, time and cost', async () => {
    const { trace } = await traced([summarise])
    expect(trace.list().map((t) => t.nodeId)).toEqual(['input', 'summarise', 'output'])
    const [one] = trace.list('summarise')
    expect(one).toMatchObject({ nodeType: 'llm_call', verdict: 'ok', modelCalls: 1, models: ['small'], inputTokens: 12, outputTokens: 3, costUsd: 0.25, depth: 0 })
    expect(one.inputs).toEqual([
      { name: 'subject', ref: '$.state.subject', type: 'string', size: 4 },
      { name: 'mail', ref: '$.state.mail', type: 'string', size: SECRET.length },
    ])
    expect(one.durationMs).toBeGreaterThanOrEqual(0)
  })

  it('copies no content: not an input, a reply, a constant, an event or an error message', async () => {
    const host: NodeHost = {
      check: () => [],
      run: async ({ emit }) => {
        emit({ type: 'output', data: SECRET })
        emit({ type: 'trace', data: { fallback: true, error: SECRET } })
        return { text: SECRET }
      },
    }
    const step = { id: 'step', type: 'registered_node', node_id: 'mail.read', node_version: 2, input_map: { body: '$.state.mail', note: SECRET }, output_map: { text: 'out' } }
    const first = await traced([summarise, step], { nodes: host })
    const failing: ILLMClient = {
      ...model,
      async *callChat() { throw new Error(SECRET) },
    }
    const second = await traced([summarise], { llmClient: failing })
    expect(second.error).toBeDefined()
    expect(second.trace.list('summarise')[0]).toMatchObject({ verdict: 'error', error: { name: 'Error' } })
    expect(JSON.stringify([first.trace.list(), second.trace.list()])).not.toContain('4471')
    expect(first.trace.list('step')[0]).toMatchObject({ node: 'mail.read@2', verdict: 'fallback' })
    expect(first.trace.list('step')[0].inputs).toEqual([{ name: 'body', ref: '$.state.mail', type: 'string', size: SECRET.length }, { name: 'note', type: 'constant' }])
  })

  it('records a node that a budget stopped', async () => {
    const { trace, error } = await traced([summarise], { budget: new BudgetMeter({ scope: 'run', limits: { modelCalls: 0 } }) })
    expect(error).toBeDefined()
    expect(trace.list('summarise')[0]).toMatchObject({ verdict: 'budget', modelCalls: 0 })
    expect(trace.list('output')).toEqual([])
  })

  it('records once for a retried node, with the number of attempts', async () => {
    let tries = 0
    const flaky: ILLMClient = {
      ...model,
      async *callChat() {
        if (tries++ === 0) throw new TypeError('network')
        yield 'ok'
      },
    }
    const { trace } = await traced([summarise], { llmClient: flaky, retryConfig: { delayBaseMs: 0 } })
    expect(trace.list('summarise')).toHaveLength(1)
    expect(trace.list('summarise')[0]).toMatchObject({ verdict: 'ok', attempts: 2, modelCalls: 2 })
  })

  it('records where a routing node sent the run', async () => {
    const route = { id: 'route', type: 'condition', branches: [], default_target: 'output' }
    const { trace } = await traced([route])
    expect(trace.list('route')[0].route).toBe('output')
  })

  it('marks the nodes of a subgraph as inside it', async () => {
    const { trace } = await traced([{ id: 'sub', type: 'subgraph', flow_ref: 'child' }], { subgraphRegistry: new Map([['child', flow([summarise])]]) })
    expect(trace.list('summarise')[0].depth).toBe(1)
    expect(trace.list('sub')[0]).toMatchObject({ depth: 0, modelCalls: 1, costUsd: 0.25 })
  })

  it('does not let a failing sink change the run', async () => {
    const context = createExecutionContext({ llmClient: model, trace: { record: () => { throw new Error('disk full') } } })
    await expect(new FlowRuntime().execute(flow([summarise]), { mail: 'x', subject: 'y' }, context)).resolves.toBeDefined()
  })
})
