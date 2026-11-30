// One trace per node run, for registered nodes: in a flow and called directly.
import { describe, it, expect } from 'vitest'
import { z } from 'zod'
import { createExecutionContext, FlowRuntime, TraceLog } from '@buildaharness/runtime'
import { createNodeHost, createRegistry, defineNode, runTraced } from './index'
import { scriptedModel } from './testkit'

const SECRET = 'account number 4471-9920'

const judge = defineNode({
  id: 'test.judge',
  version: 3,
  description: 'judges',
  kind: 'code',
  effects: { level: 'none', network: [], storage: [] },
  approval: 'none',
  budget: { modelCalls: 1, timeMs: 1000 },
  events: [],
  support: { langgraph: 'missing', crewai: 'missing', mastra: 'missing', microsoft_agent_framework: 'missing' },
  input: z.object({ mail: z.string() }),
  output: z.object({ text: z.string() }),
  failure: 'open',
  fallback: () => ({ text: 'unknown' }),
  ports: ['model'],
  run: async ({ mail }, { ports }) => ({ text: await ports.model.callChatSync([{ role: 'user', content: mail }], { model: 'small' }) }),
})

const flow = {
  spec_version: '1.0.0',
  id: 'node-trace',
  state_schema: { type: 'object', properties: { mail: { type: 'string' } } },
  nodes: [
    { id: 'input', type: 'input' },
    { id: 'step', type: 'registered_node', node_id: 'test.judge', node_version: 3, input_map: { mail: '$.state.mail' }, output_map: { text: 'text' } },
    { id: 'output', type: 'output' },
  ],
  edges: [
    { type: 'direct', from: 'input', to: 'step' },
    { type: 'direct', from: 'step', to: 'output' },
  ],
}

describe('traces of registered nodes', () => {
  it('counts the calls a node makes through its port in the flow trace', async () => {
    const trace = new TraceLog()
    const model = scriptedModel(['fine'])
    const nodes = createNodeHost(createRegistry([judge]), { ports: { model } })
    await new FlowRuntime().execute(flow, { mail: SECRET }, createExecutionContext({ llmClient: model, nodes, trace }))
    expect(trace.list('step')[0]).toMatchObject({ node: 'test.judge@3', verdict: 'ok', modelCalls: 1, models: ['small'] })
  })

  it('traces a direct call, without content', async () => {
    const trace = new TraceLog()
    await runTraced(judge, { mail: SECRET }, { ports: { model: scriptedModel([SECRET]) } }, trace)
    expect(trace.list()).toHaveLength(1)
    expect(trace.list()[0]).toMatchObject({ node: 'test.judge@3', verdict: 'ok', modelCalls: 1, inputs: [{ name: 'mail', type: 'string', size: SECRET.length }] })
    expect(JSON.stringify(trace.list())).not.toContain('4471')
  })

  it('says when the fallback was used, when approval was refused and when the input was wrong', async () => {
    const trace = new TraceLog()
    // no reply left, so the node fails open
    await runTraced(judge, { mail: 'x' }, { ports: { model: scriptedModel([]) } }, trace)
    const gated = defineNode({ ...judge.spec, id: 'test.gated', approval: 'required' })
    await expect(runTraced(gated, { mail: 'x' }, { ports: { model: scriptedModel([]) }, approve: async () => false }, trace)).rejects.toThrow('not approved')
    await expect(runTraced(judge, { mail: 7 } as never, {}, trace)).rejects.toThrow()
    expect(trace.list().map((t) => [t.verdict, t.error?.code])).toEqual([['fallback', undefined], ['denied', 'approval'], ['error', 'input']])
  })
})
