// What the compilers of the Python targets (and Mastra) share about harness canvas nodes: which node types are harness
// nodes, which nodes act (and so pass the action gate), and which flow-state keys a harness node reads or writes.
// (The local-mode function bodies that used to live here went with local mode, 2026-12-10; harness-service.ts writes
// the service-mode ones.)
import { get, truthy } from './python.js'

type Node = Record<string, any>

export const HARNESS_NODE_TYPES = new Set([
  'gather_evidence', 'apply_tool_reliability', 'update_world_model', 'world_model', 'hypothesis_set', 'control_state',
  'task_graph_node', 'verification_gate', 'recovery_node', 'evidence_store_node', 'experience_store_node', 'reviewer_pass',
  'process_concept',
])

const configOf = (node: Node): Node => (truthy(node['harness_config']) ? node['harness_config'] : {})

/** The node types that call a model, a tool, a store or other code. */
const ACTING_TYPES = new Set(['llm_call', 'tool_invoke', 'memory_read', 'memory_write', 'agent_role', 'agent_debate', 'subgraph', 'registered_node', 'map_nodes'])
export const acts = (node: Node): boolean =>
  ACTING_TYPES.has(node['type']) ||
  (node['type'] === 'transform' && get<unknown>(node, 'mode', 'mapping') === 'fn_ref' && truthy(get(node, 'fn_ref', ''))) ||
  (node['type'] === 'parallel_join' && get<unknown>(node, 'join_reducer', 'merge') === 'fn_ref' && truthy(get(node, 'join_fn_ref', '')))

/** Only a flow with a control_state node is gated. */
export const hasControlState = (nodes: Node[]): boolean => nodes.some((n) => n['type'] === 'control_state')

export const isReadOnly = (node: Node): boolean => truthy(configOf(node)['read_only'])

/** How a state key is declared: only read, written by the node, or appended to. */
export type KeyUse = 'read' | 'written' | 'appended'

/** The flow state keys a harness node reads or writes. */
export function harnessStateKeys(node: Node, inputKey: unknown): [key: unknown, use: KeyUse][] {
  const writes = (...keys: string[]): [unknown, KeyUse][] => (isReadOnly(node) ? [] : keys.map((k) => [k, 'written']))
  switch (node['type']) {
    case 'gather_evidence':
      return [['tool_output', 'read'], [inputKey, 'read']]
    case 'update_world_model':
      return isReadOnly(node) ? [['world_model_state', 'read']] : [...writes('world_model_state'), ['observations', 'appended']]
    case 'control_state':
      return writes('control_state')
    case 'verification_gate':
      return writes('verification_result')
    case 'recovery_node':
      return writes('loop_break_hint', 'recovery_cap_reached', 'verification_result')
    default:
      return []
  }
}
