// The function body around a harness node's code (harness-nodes.ts), shared by the LangGraph and Microsoft Agent
// Framework compilers: it binds the names that code works on to the run's harness state, applies the result to that
// state and returns what the node adds to the flow state.
import * as harness from './harness-nodes.js'
import { get, truthy } from './python.js'

type Node = Record<string, any>

export const HARNESS_NODE_TYPES = new Set([
  'gather_evidence', 'apply_tool_reliability', 'update_world_model', 'world_model', 'hypothesis_set', 'control_state',
  'task_graph_node', 'verification_gate', 'recovery_node', 'evidence_store_node', 'experience_store_node', 'reviewer_pass',
  'process_concept',
])

/** The verification gate, checking against the run's own evidence and world model. */
export const verificationGate = (node: Node): string =>
  harness.verificationGate(node, 'result', 'verification_tools', 'success_criteria', 'assumptions', 'task_risk', 'verify_result', 'evidence_store', 'world_model')

export const reviewerPass = (node: Node): string =>
  harness.reviewerPass(node, 'world_model', 'task_graph', 'hypothesis_set', 'reviewer_result', '_harness_state.failure_diagnostics', 'diagnostics', 'evidence_store')

const configOf = (node: Node): Node => (truthy(node['harness_config']) ? node['harness_config'] : {})

/** The node types that call a model, a tool, a store or other code. */
const ACTING_TYPES = new Set(['llm_call', 'tool_invoke', 'memory_read', 'memory_write', 'agent_role', 'agent_debate', 'subgraph', 'registered_node', 'map_nodes'])
export const acts = (node: Node): boolean =>
  ACTING_TYPES.has(node['type']) ||
  (node['type'] === 'transform' && get<unknown>(node, 'mode', 'mapping') === 'fn_ref' && truthy(get(node, 'fn_ref', ''))) ||
  (node['type'] === 'parallel_join' && get<unknown>(node, 'join_reducer', 'merge') === 'fn_ref' && truthy(get(node, 'join_fn_ref', '')))

/** Only a flow with a control_state node is gated. */
export const hasControlState = (nodes: Node[]): boolean => nodes.some((n) => n['type'] === 'control_state')

/** The Python of what a gated node calls first. `run` is the expression that gives the run's harness state. */
export const actionGate = (parameters: string, run: string): string => `# ─── Action gate ─────────────────────────────────────────────────────────────
from harness.escalation import EscalationHalt as _EscalationHalt, SurfaceBlocker as _SurfaceBlocker
from harness.gates import action_gate as _action_gate


def _check_action(${parameters}) -> None:
    """The harness's action gate: while the control state is BLOCKED nothing is done, and the run halts."""
    run = ${run}
    control = run.control_state
    verdict = _action_gate(None, control_state=control, world_model=run.world_model,
                           diagnostics=run.diagnostics, failure_diagnostics=run.failure_diagnostics)
    if verdict == 'PASS':
        return
    raise _EscalationHalt(_SurfaceBlocker(
        reason='blocked_state',
        missing_info=[f'{b.recovery_action_class} ({b.dimension})' for b in control.block_mask]
        or ['human clarification required'],
        current_task_summary=f'node {node_id!r} was not run: the control state is BLOCKED',
    ))

`

export const isReadOnly = (node: Node): boolean => truthy(configOf(node)['read_only'])

/** What the node's code leaves to be done to the harness state. */
function applied(node: Node, repr: (value: unknown) => string): string {
  switch (node['type']) {
    case 'update_world_model':
      return `_recompute_belief_health(world_model, diagnostics)
`
    case 'control_state':
      // resolved once more with what only the run holds: failure matches and a reviewer's pending finding
      return `control_state = _resolve_control_state(diagnostics, world_model, _harness_state.failure_diagnostics,
                                       None, _harness_state.pending_reviewer_verdict)
_harness_state.pending_reviewer_verdict = None
_harness_state.control_state = control_state
`
    case 'reviewer_pass':
      return `if reviewer_result.pending_verdict is not None:
    _harness_state.pending_reviewer_verdict = reviewer_result.pending_verdict
for _task in task_graph.tasks:
    if _task.id in reviewer_result.reopened_task_ids:
        _task.status = 'PENDING'
`
    case 'process_concept': {
      const concept = configOf(node)['concept_id']
      if (typeof concept !== 'string' || !concept) return ''
      return `from harness.process_registry import DEFAULT_REGISTRY as _registry
from harness.process_tools import load_process as _seed_process
if ${repr(concept)} in _registry.list_available():
    _seed_process(${repr(concept)}, task_graph, _registry)
else:
    import logging as _logging
    _logging.getLogger(__name__).warning('process concept %r is not registered: no tasks added', ${repr(concept)})
`
    }
    default:
      return ''
  }
}

/** The return statement. `appends` says whether the flow state itself appends to `observations`. */
function returned(node: Node, appends: boolean): string {
  if (isReadOnly(node)) return 'return {}\n'
  switch (node['type']) {
    case 'update_world_model':
      return `_uwm_base = dict(state.get('world_model_state') or {})
_uwm_base.update(world_model.to_dict())
return {'world_model_state': _uwm_base, 'observations': ${appends ? '_new_obs_dicts' : "list(state.get('observations') or []) + _new_obs_dicts"}}
`
    case 'control_state':
      return `from harness.control_state import risk_summary as _risk_summary
return {'control_state': _risk_summary(control_state)}
`
    case 'verification_gate':
      return `_vg_sw = strategy_state.switch_count if strategy_state is not None else 0
if _vg_sw >= 2:
    return {'verification_result': {'passed': True, 'failed_layers': [],
                                    'reason': 'Recovery cap — verification bypassed'}}
return {'verification_result': {
    'passed': not verify_result.has_critical_failure,
    'failed_layers': [lr.layer for lr in verify_result.layer_results if lr.status == 'FAIL'],
    'reason': ('All layers passed' if not verify_result.has_critical_failure else
               'Failed: ' + ', '.join(lr.layer for lr in verify_result.layer_results if lr.status == 'FAIL')),
}}
`
    case 'recovery_node':
      return `_vr_fl = (state.get('verification_result') or {}).get('failed_layers') or []
_sw = strategy_state.switch_count if strategy_state is not None else 0
_strat = strategy_state.current_strategy if strategy_state is not None else ''
_hint = (f'Recovery strategy: {_strat}. Fix these verification failures: '
         + '; '.join(_vr_fl)) if _vr_fl else ''
if _sw >= 2 and _vr_fl:
    return {'loop_break_hint': _hint, 'recovery_cap_reached': True,
            'verification_result': {'passed': True, 'failed_layers': [],
                                    'reason': 'Recovery cap — accepting response after 2 retries'}}
return {'loop_break_hint': _hint}
`
    default:
      return 'return {}\n'
  }
}

export interface HarnessBody {
  /** The node's own code, from harness-nodes.ts. */
  core: string
  /** harness_meta.input_key: where gather_evidence looks when there is no tool_output. */
  inputKey: unknown
  appends: boolean
  repr: (value: unknown) => string
}

/** The body of a harness node's function, without indentation. */
export function harnessBody(node: Node, { core, inputKey, appends, repr }: HarnessBody): string {
  let preamble = `# Harness node — shared state from _harness_state
world_model = _harness_state.world_model
# Seed world model from persisted state snapshot on turn 2+
_wm_snap = state.get('world_model_state')
if (_wm_snap and isinstance(_wm_snap, dict)
        and 'observations' in _wm_snap
        and not world_model.observations and not world_model.beliefs):
    from harness.world_model import WorldModel as _WorldModel
    _harness_state.world_model = _WorldModel.from_dict(_wm_snap)
    world_model = _harness_state.world_model
evidence_store = _harness_state.evidence_store
hypothesis_set = _harness_state.hypothesis_set
diagnostics = _harness_state.diagnostics
task_graph = _harness_state.task_graph
strategy_state = _harness_state.strategy_state
tool_manifest = _harness_state.tool_manifest
tool_output = (state.get('tool_output') or state.get(${repr(inputKey)}, ''))
result = state.get('result', {})
success_criteria = []
assumptions = list(world_model.assumptions)
task_risk = None
`
  if (node['type'] === 'verification_gate') {
    // with result_key set (say 'response_draft'), the verifier must see that content, not {}
    const resultKey = get<unknown>(configOf(node), 'result_key', 'result')
    if (resultKey !== 'result') preamble += `result = state.get(${repr(resultKey)}) or result\n`
    // as the harness runtime does: every layer may run, and one without an input to check is skipped
    preamble += 'from harness.runtime import _ALL_TOOLS_AVAILABLE as verification_tools\n'
  }
  const postamble = `# Write back mutated harness structures
_harness_state.evidence_store = evidence_store
_harness_state.hypothesis_set = hypothesis_set
_harness_state.strategy_state = strategy_state
_harness_state.world_model = world_model
_harness_state.task_graph = task_graph
_harness_state.diagnostics = diagnostics
_harness_state.tool_manifest = tool_manifest
`
  return preamble + core + applied(node, repr) + postamble + returned(node, appends)
}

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
