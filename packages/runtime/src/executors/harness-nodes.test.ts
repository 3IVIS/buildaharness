import { describe, it, expect, vi } from 'vitest'
import { FlowRuntime } from '../runtime'
import { createExecutionContext } from '../context'
import { FlowState } from '../state'
import { assertRuntimeFlowSpec } from '../spec/schema'
import type { ILLMClient } from '../llm-client'
import { getExecutor } from './index'
import { harnessRunOf } from './harness-nodes'

const HARNESS_NODES = [
  'gather_evidence', 'apply_tool_reliability', 'update_world_model', 'world_model', 'hypothesis_set', 'control_state',
  'task_graph_node', 'verification_gate', 'recovery_node', 'evidence_store_node', 'experience_store_node', 'reviewer_pass',
]

const model = (reply = ''): ILLMClient => ({
  callChat: vi.fn(),
  callChatSync: vi.fn().mockResolvedValue(reply),
  callChatStructured: vi.fn(),
})

const FLOW = assertRuntimeFlowSpec({
  spec_version: '0.2.0',
  id: 'harness-exec-flow',
  harness_meta: { enabled: true, input_key: 'message' },
  nodes: [
    { id: 'start', type: 'input' },
    { id: 'gather', type: 'gather_evidence', harness_config: { source_tool: 'unit_test_runner' } },
    { id: 'update_wm', type: 'update_world_model' },
    { id: 'ctrl', type: 'control_state' },
    { id: 'verify', type: 'verification_gate', harness_config: { enabled_layers: ['syntax'] } },
    { id: 'done', type: 'output' },
  ],
  edges: [
    { type: 'direct', from: 'start', to: 'gather' },
    { type: 'direct', from: 'gather', to: 'update_wm' },
    { type: 'direct', from: 'update_wm', to: 'ctrl' },
    { type: 'direct', from: 'ctrl', to: 'verify' },
    { type: 'direct', from: 'verify', to: 'done' },
  ],
})

describe('harnessNodes option of the client runtime', () => {
  it('is off by default: every harness node type is still a pass-through that changes nothing', async () => {
    for (const type of HARNESS_NODES) {
      const ctx = createExecutionContext({ llmClient: model() })
      expect(ctx.harnessNodes).toBeUndefined()
      const state = new FlowState()
      state.patch({ tool_output: 'seen', message: 'hi' })
      const out = await getExecutor(type)!({ id: 'n', type, position: { x: 0, y: 0 } } as never, state, ctx)
      expect(out.stateUpdate).toEqual({})
    }
    const stubbed = createExecutionContext({ llmClient: model(), harnessNodes: 'stub' })
    const out = await getExecutor('gather_evidence')!({ id: 'n', type: 'gather_evidence' } as never, new FlowState(), stubbed)
    expect(out.stateUpdate).toEqual({})
    expect(harnessRunOf(stubbed).evidenceStore.observations).toEqual([])
  })

  it('the default flow run leaves the flow state as the inputs made it', async () => {
    const ctx = createExecutionContext({ llmClient: model() })
    const state = await new FlowRuntime().execute(FLOW, { message: 'hello' }, ctx)
    expect(Object.keys(state.toJSON()).sort()).toEqual(['message'])
  })

  it("'execute' runs the TypeScript node functions on one harness state for the run", async () => {
    const ctx = createExecutionContext({ llmClient: model(), harnessNodes: 'execute', harnessInputKey: 'message' })
    const state = await new FlowRuntime().execute(FLOW, { message: 'hello' }, ctx)
    const data = state.toJSON() as Record<string, any>
    expect(data.world_model_state.observations.map((o: { content: string }) => o.content)).toEqual(['hello'])
    expect(data.observations).toEqual([expect.objectContaining({ content: 'hello', source: 'unit_test_runner' })])
    expect(data.control_state).toBe('NORMAL')
    expect(data.verification_result).toEqual({ passed: true, failed_layers: [], reason: 'All layers passed' })
    const run = harnessRunOf(ctx)
    expect(run.evidenceStore.observations).toHaveLength(1)
    expect(run.worldModel.observations).toHaveLength(1)
  })

  it("'execute' keeps nodes' lifecycle events", async () => {
    const ctx = createExecutionContext({ llmClient: model(), harnessNodes: 'execute' })
    const seen: string[] = []
    ctx.eventBus.subscribe('node:start', (e) => seen.push(`start ${e.nodeId}`))
    ctx.eventBus.subscribe('node:complete', (e) => seen.push(`complete ${e.nodeId}`))
    await new FlowRuntime().execute(FLOW, { message: 'hello' }, ctx)
    expect(seen).toContain('start gather')
    expect(seen).toContain('complete gather')
    expect(seen.filter((s) => s === 'start gather')).toHaveLength(1)
  })

  it("'execute' infers beliefs through the run's model client", async () => {
    const llm = model('{"beliefs": [{"statement": "it said hello", "confidence": 0.9, "derived_from": ["x"]}]}')
    const ctx = createExecutionContext({ llmClient: llm, harnessNodes: 'execute' })
    const node = { id: 'u', type: 'update_world_model', harness_config: { integration_mode: 'infer_beliefs' } } as never
    const run = harnessRunOf(ctx)
    run.evidenceStore.observations.push({ id: 'e1', obs: 'hello', reliability: 'HIGH', source: 'web', evidence_type: 'OBSERVATION', freshness: new Date().toISOString() })
    await getExecutor('update_world_model')!(node, new FlowState(), ctx)
    expect(llm.callChatSync).toHaveBeenCalledTimes(1)
    expect(run.worldModel.beliefs.map((b) => b.statement)).toEqual(['it said hello'])
  })

  it("'execute' seeds the task graph from a process_concept node and still records the concept id", async () => {
    const ctx = createExecutionContext({ llmClient: model(), harnessNodes: 'execute' })
    const node = { id: 'p', type: 'process_concept', harness_config: { concept_id: 'debug_test_failure' } } as never
    await getExecutor('process_concept')!(node, new FlowState(), ctx)
    expect(ctx.harnessMeta.process_concept_id).toBe('debug_test_failure')
    expect(harnessRunOf(ctx).taskGraph.tasks.map((t) => t.id)).toContain('debug_test_failure:reproduce_failure')
  })

  it("a process_concept node without a concept id still fails in both modes", async () => {
    for (const mode of ['stub', 'execute'] as const) {
      const ctx = createExecutionContext({ llmClient: model(), harnessNodes: mode })
      await expect(getExecutor('process_concept')!({ id: 'p', type: 'process_concept' } as never, new FlowState(), ctx)).rejects.toThrow(/concept_id/)
    }
  })

  it('a harness state belongs to one run: two contexts do not share it', () => {
    const a = createExecutionContext({ llmClient: model(), harnessNodes: 'execute' })
    const b = createExecutionContext({ llmClient: model(), harnessNodes: 'execute' })
    expect(harnessRunOf(a)).toBe(harnessRunOf({ ...a }))
    expect(harnessRunOf(a)).not.toBe(harnessRunOf(b))
  })
})
