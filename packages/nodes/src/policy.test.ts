// No node version and no flow change gets past an approval.
import { describe, it, expect, vi } from 'vitest'
import { z } from 'zod'
import { createExecutionContext, FlowRuntime, InMemoryAdapter, ToolRegistry, type ToolPolicy } from '@buildaharness/runtime'
import { createNodeHost, createRegistry, defineNode, type NodeHostOptions } from './index'
import type { NodeDeclaration, NodeFunction } from './contract'
import { scriptedModel } from './testkit'

const ran = vi.fn()
const node = (version: number, approval: 'none' | 'required', level: 'reversible' | 'irreversible' = 'reversible') =>
  defineNode({
    id: 'test.send',
    version,
    description: 'sends',
    kind: 'code',
    effects: { level, network: [], storage: [] },
    approval,
    failure: 'open',
    fallback: () => ({}),
    budget: { modelCalls: 0, timeMs: 1000 },
    events: [],
    support: { langgraph: 'missing', crewai: 'missing', mastra: 'missing', microsoft_agent_framework: 'missing' } as NodeDeclaration['support'],
    input: z.object({}),
    output: z.object({}),
    ports: [],
    run: async () => {
      ran(version)
      return {}
    },
  })

const chain = (...ids: string[]) => ids.slice(1).map((to, i) => ({ type: 'direct', from: ids[i], to }))
const flow = (step: Record<string, unknown>) => ({
  spec_version: '1.0.0',
  id: 'send-flow',
  nodes: [{ id: 'input', type: 'input' }, { id: 'send', ...step }, { id: 'output', type: 'output' }],
  edges: chain('input', 'send', 'output'),
})
const versionStep = (version: number) => flow({ type: 'registered_node', node_id: 'test.send', node_version: version })

const runNodes = (nodes: NodeFunction<any, any, any>[], version: number, options: NodeHostOptions = {}) => {
  ran.mockClear()
  return new FlowRuntime().execute(versionStep(version), {}, createExecutionContext({ llmClient: scriptedModel([]), nodes: createNodeHost(createRegistry(nodes), options) }))
}
const refused = { cause: expect.objectContaining({ code: 'approval' }) }

describe('approval for registered nodes', () => {
  it('cannot be left out of a node with irreversible effects', () => {
    expect(() => node(1, 'none', 'irreversible')).toThrow('irreversible effects need approval')
  })

  it.each([
    ['a newer version drops it', 2],
    ['a flow pins an older version without it', 0],
  ])('still applies when %s', async (_what, which) => {
    const versions = which === 2 ? [node(1, 'required'), node(2, 'none')] : [node(1, 'none'), node(2, 'required')]
    await expect(runNodes(versions, which === 2 ? 2 : 1)).rejects.toMatchObject(refused)
    expect(ran).not.toHaveBeenCalled()
    const approve = vi.fn(async () => true)
    await runNodes(versions, which === 2 ? 2 : 1, { approve })
    expect(approve).toHaveBeenCalledTimes(1)
    expect(ran).toHaveBeenCalledTimes(1)
  })

  it("applies the surface's policy, which can add an approval or deny, and not take one away", async () => {
    await expect(runNodes([node(1, 'none')], 1, { policy: () => 'require_approval' })).rejects.toMatchObject(refused)
    await expect(runNodes([node(1, 'none')], 1, { policy: () => 'deny', approve: async () => true })).rejects.toMatchObject(refused)
    await expect(runNodes([node(1, 'required')], 1, { policy: () => 'allow' })).rejects.toMatchObject(refused)
    // an answer that is not understood is not a yes, and a policy that throws stops the node
    await expect(runNodes([node(1, 'none')], 1, { policy: () => 'sure' as 'allow' })).rejects.toMatchObject(refused)
    await expect(
      runNodes([node(1, 'none')], 1, {
        policy: () => {
          throw new Error('policy broke')
        },
      }),
    ).rejects.toThrow()
    expect(ran).not.toHaveBeenCalled()
  })

  it('applies when the node is called directly', async () => {
    ran.mockClear()
    await expect(node(1, 'none')({}, { policy: () => 'require_approval' })).rejects.toThrow('needs approval')
    expect(ran).not.toHaveBeenCalled()
  })
})

describe('approval for tool calls', () => {
  const send = vi.fn(async () => 'sent')
  const registry = (approval?: 'required') => {
    const tools = new ToolRegistry()
    tools.register('send_email', { name: 'send_email', approval, execute: send })
    return tools
  }
  const toolFlow = flow({ type: 'tool_invoke', tool_id: 'send_email', output_map: { result: 'sent' } })
  const run = (spec: unknown, toolPolicy: ToolPolicy | undefined, approval?: 'required') => {
    send.mockClear()
    return new FlowRuntime().execute(spec, {}, createExecutionContext({ llmClient: scriptedModel([]), toolRegistry: registry(approval), toolPolicy }))
  }
  const named: ToolPolicy['check'] = ({ tool }) => (tool === 'send_email' ? 'require_approval' : 'allow')

  it('holds whether the tool or the policy asks for it, and in a subgraph', async () => {
    await expect(run(toolFlow, undefined, 'required')).rejects.toThrow('needs approval, and nothing here can give it')
    await expect(run(toolFlow, { check: named, approve: async () => false })).rejects.toThrow('not approved')
    await expect(run(toolFlow, { check: () => 'deny', approve: async () => true })).rejects.toThrow('denied by policy')
    expect(send).not.toHaveBeenCalled()

    const approve = vi.fn(async () => true)
    const context = createExecutionContext({
      llmClient: scriptedModel([]),
      toolRegistry: registry(),
      toolPolicy: { check: named, approve },
      subgraphRegistry: new Map([['send-flow', toolFlow]]),
    })
    await new FlowRuntime().execute(flow({ type: 'subgraph', flow_ref: 'send-flow' }), {}, context)
    expect(approve).toHaveBeenCalledWith({ nodeId: 'send/send', tool: 'send_email', args: {} })
  })

  it('holds for a tool an agent calls, and gives an agent only its own tools', async () => {
    const spec = (tools: string[]) => ({
      ...flow({ type: 'agent_role', config: { agent_ref: 'a', task_description: 'send' } }),
      agents: [{ id: 'a', role: 'r', goal: 'g', backstory: 'b', model: 'm', tools }],
    })
    const model = () => scriptedModel([{ content: '', toolCalls: [{ id: '1', name: 'send_email', input: {} }] }, { content: 'done' }])
    for (const [tools, policy, reason] of [
      [['send_email'], { check: named }, 'needs approval'],
      [[], { approve: async () => true }, "not one of this agent's tools"],
    ] as const) {
      send.mockClear()
      const llm = model()
      const state = await new FlowRuntime().execute(spec([...tools]), {}, createExecutionContext({ llmClient: llm, toolRegistry: registry(), toolPolicy: policy }))
      expect(send).not.toHaveBeenCalled()
      expect(JSON.stringify(llm.calls[1]!.messages)).toContain(reason)
      expect(state.get('agent_output')).toBe('done')
    }
  })

  it('leaves a run interrupted while asking free to be carried on and asked again', async () => {
    const store = new InMemoryAdapter()
    let answer = false
    const context = () =>
      createExecutionContext({
        llmClient: scriptedModel([]),
        toolRegistry: registry('required'),
        toolPolicy: { approve: async () => answer },
        checkpoint: { store, runId: 'r' },
      })
    send.mockClear()
    await expect(new FlowRuntime().execute(toolFlow, {}, context())).rejects.toThrow('not approved')
    answer = true
    expect((await new FlowRuntime().resumeRun(toolFlow, context())).get('sent')).toBe('sent')
    expect(send).toHaveBeenCalledTimes(1)
  })
})
