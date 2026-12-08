import type { Node } from '../spec/schema'
import type { FlowState } from '../state'
import type { ExecutionContext } from '../context'
import { inputExecutor } from './input'
import { llmCallExecutor } from './llm-call'
import { transformExecutor } from './transform'
import { conditionExecutor } from './condition'
import { outputExecutor } from './output'
import { parallelForkExecutor } from './parallel-fork'
import { parallelJoinExecutor } from './parallel-join'
import { memoryReadExecutor } from './memory-read'
import { memoryWriteExecutor } from './memory-write'
import { toolInvokeExecutor } from './tool-invoke'
import { hitlBreakpointExecutor } from './hitl-breakpoint'
import { agentRoleExecutor } from './agent-role'
import { agentDebateExecutor } from './agent-debate'
import { subgraphExecutor } from './subgraph'
import { registeredNodeExecutor } from './registered-node'
import { mapNodesExecutor } from './map-nodes'
import { processConceptExecutor } from './process-concept'
import { harnessNodeExecutor } from './harness-nodes'

export interface ExecutorOutput {
  stateUpdate: Record<string, unknown>
  routeToNodeId?: string
  tokenCount?: number
}

export type ExecutorFn = (
  node: Node,
  state: FlowState,
  context: ExecutionContext,
) => Promise<ExecutorOutput>

// Passthrough stub — emits lifecycle events and returns empty state update.
// Used for node types scheduled for later phases (hitl_breakpoint/agent_role/agent_debate/subgraph → P4).
export async function _stubExecutor(node: Node, _state: FlowState, context: ExecutionContext): Promise<ExecutorOutput> {
  context.eventBus.emit({ type: 'node:start', nodeId: node.id, nodeType: node.type })
  context.eventBus.emit({ type: 'node:complete', nodeId: node.id, nodeType: node.type, durationMs: 0 })
  return { stateUpdate: {} }
}

// A harness canvas node: the TypeScript node function when the context says `harnessNodes: 'execute'`, else what it was
// before (a pass-through stub; for process_concept, the executor that records the concept id).
const harnessAware = (fallback: ExecutorFn): ExecutorFn => (node, state, context) =>
  context.harnessNodes === 'execute' ? harnessNodeExecutor(node, state, context) : fallback(node, state, context)

const REGISTRY = new Map<string, ExecutorFn>([
  ['input', inputExecutor],
  ['llm_call', llmCallExecutor],
  ['transform', transformExecutor],
  ['condition', conditionExecutor],
  ['output', outputExecutor],
  // P2 parallel executors
  ['parallel_fork', parallelForkExecutor],
  ['parallel_join', parallelJoinExecutor],
  // P3 executors
  ['memory_read', memoryReadExecutor],
  ['memory_write', memoryWriteExecutor],
  ['tool_invoke', toolInvokeExecutor],
  // P4 executors
  ['hitl_breakpoint', hitlBreakpointExecutor],
  ['agent_role', agentRoleExecutor],
  ['agent_debate', agentDebateExecutor],
  ['subgraph', subgraphExecutor],
  ['registered_node', registeredNodeExecutor],
  ['map_nodes', mapNodesExecutor],
  // P-PC executor
  ['process_concept', harnessAware(processConceptExecutor)],
  // Harness node types. By default (`harnessNodes` absent or 'stub') the runtime treats them as passthrough stubs that
  // emit lifecycle events but do not modify state, so harness-enabled flows load and run without error. With
  // `harnessNodes: 'execute'` on the context they run the TypeScript node functions of @buildaharness/harness.
  ['gather_evidence', harnessAware(_stubExecutor)],
  ['update_world_model', harnessAware(_stubExecutor)],
  ['apply_tool_reliability', harnessAware(_stubExecutor)],
  ['recovery_node', harnessAware(_stubExecutor)],
  // Canvas observability node types (display-only, no execution semantics)
  ['world_model', harnessAware(_stubExecutor)],
  ['hypothesis_set', harnessAware(_stubExecutor)],
  ['control_state', harnessAware(_stubExecutor)],
  ['task_graph_node', harnessAware(_stubExecutor)],
  ['verification_gate', harnessAware(_stubExecutor)],
  ['evidence_store_node', harnessAware(_stubExecutor)],
  ['experience_store_node', harnessAware(_stubExecutor)],
  ['reviewer_pass', harnessAware(_stubExecutor)],
])

export function getExecutor(nodeType: string): ExecutorFn | undefined {
  return REGISTRY.get(nodeType)
}

export function registerExecutor(nodeType: string, fn: ExecutorFn): void {
  REGISTRY.set(nodeType, fn)
}

export function unregisterExecutor(nodeType: string): void {
  REGISTRY.delete(nodeType)
}
