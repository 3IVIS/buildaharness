// The harness canvas node types, executed: gather_evidence, apply_tool_reliability, update_world_model, world_model,
// hypothesis_set, control_state, task_graph_node, verification_gate, recovery_node, evidence_store_node,
// experience_store_node, reviewer_pass and process_concept. The functions are @buildaharness/harness's (canvas-nodes);
// this file gives them the run's harness state and the flow state. They run only when the context says
// `harnessNodes: 'execute'` (index.ts); by default these node types stay pass-through stubs.
import { createCanvasRun, runCanvasNode, isCanvasNodeType, type CanvasRun } from '@buildaharness/harness'
import type { Node } from '../spec/schema'
import type { FlowState } from '../state'
import type { ExecutionContext } from '../context'
import type { ExecutorOutput } from './index'
import { processConceptExecutor } from './process-concept'

// The context is copied for each node (and branch), but harnessMeta is the one object every copy shares: one run state per run.
const RUNS = new WeakMap<object, CanvasRun>()

export function harnessRunOf(context: ExecutionContext): CanvasRun {
  let run = RUNS.get(context.harnessMeta)
  if (!run) {
    run = createCanvasRun(context.checkpoint?.runId ?? '')
    RUNS.set(context.harnessMeta, run)
  }
  return run
}

export async function harnessNodeExecutor(node: Node, state: FlowState, context: ExecutionContext): Promise<ExecutorOutput> {
  if (!isCanvasNodeType(node.type)) throw new Error(`harnessNodeExecutor called with node type "${node.type}"`)
  // process_concept keeps its own checks and records the concept id for the run; the node function then seeds the task graph
  const own = node.type === 'process_concept' ? await processConceptExecutor(node, state, context) : undefined
  if (!own) context.eventBus.emit({ type: 'node:start', nodeId: node.id, nodeType: node.type })
  const start = Date.now()
  const config = ((node as Record<string, unknown>).harness_config ?? {}) as Record<string, unknown>
  const result = await runCanvasNode(node.type, harnessRunOf(context), config, state.toJSON(), {
    inputKey: context.harnessInputKey ?? 'input',
    appendsObservations: false, // a patch of the flow state replaces the key, so the node returns the whole list
    deps: {
      complete: (prompt, model) => context.llmClient.callChatSync([{ role: 'user', content: prompt }], { model, temperature: 0 }),
      warn: (message) => console.warn(message),
    },
  })
  if (!own) context.eventBus.emit({ type: 'node:complete', nodeId: node.id, nodeType: node.type, durationMs: Date.now() - start })
  return { stateUpdate: result.flowStateUpdate }
}
