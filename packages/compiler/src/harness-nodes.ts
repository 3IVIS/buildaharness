// The Python code each harness node type compiles to, shared by the Python-target compilers. Ported from the removed
// Python node_compilers.py (2026-12-05); harness-nodes.test.ts checks the output stays equal to
// fixtures/golden/harness-nodes.json, which is now maintained by hand.
import { SpecError } from './check-shape.js'
import { get, repr, str, truthy } from './python.js'

type Node = Record<string, unknown>

const configOf = (node: Node): Record<string, unknown> => (truthy(node['harness_config']) ? (node['harness_config'] as Record<string, unknown>) : {})

export function gatherEvidence(node: Node, store: string): string {
  const config = configOf(node)
  const sourceTool = get(config, 'source_tool', '')
  const evidenceType = get(config, 'evidence_type', 'OBSERVATION')
  const override = get(config, 'reliability_override', null)
  if (truthy(override)) return `import uuid as _uuid
from datetime import UTC as _UTC, datetime as _datetime
from harness.evidence import Evidence as _Evidence
from harness.tool_reliability import get_envelope as _get_envelope
_ev_reliability = ${repr(override)}
_ev = _Evidence(
    id=str(_uuid.uuid4()),
    obs=str(tool_output),
    reliability=_ev_reliability,
    source=${repr(sourceTool)},
    evidence_type=${repr(evidenceType)},
    freshness=_datetime.now(_UTC).isoformat(),
)
${store}.append(_ev)
`
  return `import uuid as _uuid
from datetime import UTC as _UTC, datetime as _datetime
from harness.evidence import Evidence as _Evidence
from harness.tool_reliability import get_envelope as _get_envelope
_ev_reliability = (_get_envelope(${repr(sourceTool)}).max_conclusion_reliability if _get_envelope(${repr(sourceTool)}) is not None else 'HIGH')
_ev = _Evidence(
    id=str(_uuid.uuid4()),
    obs=str(tool_output),
    reliability=_ev_reliability,
    source=${repr(sourceTool)},
    evidence_type=${repr(evidenceType)},
    freshness=_datetime.now(_UTC).isoformat(),
)
${store}.append(_ev)
`
}

export function applyToolReliability(node: Node, store: string, diagnostics: string): string {
  if (get<string>(configOf(node), 'apply_to', 'inferences_only') === 'inferences_only') return `from harness.tool_reliability import get_envelope as _get_envelope
_RELIABILITY_RANKS = {'LOW': 0, 'MEDIUM': 1, 'HIGH': 2}
_RANK_TO_RELIABILITY = {0: 'LOW', 1: 'MEDIUM', 2: 'HIGH'}
_new_entries = []
for _e in list(${store}.observations):
    if _e.evidence_type != "INFERENCE":
        _new_entries.append(_e)
        continue
    _env = _get_envelope(_e.source)
    if _env is not None:
        _cur_rank = _RELIABILITY_RANKS[_e.reliability]
        _cap_rank = _RELIABILITY_RANKS[_env.max_conclusion_reliability]
        if _cur_rank > _cap_rank:
            from dataclasses import replace as _dc_replace
            _e = _dc_replace(_e, reliability=_RANK_TO_RELIABILITY[_cap_rank])
    _new_entries.append(_e)
${store}.observations = _new_entries
if isinstance(${diagnostics}, dict):
    ${diagnostics}.setdefault("verification_health", {})["feasibility"] = 1.0
`
  return `from harness.tool_reliability import get_envelope as _get_envelope
_RELIABILITY_RANKS = {'LOW': 0, 'MEDIUM': 1, 'HIGH': 2}
_RANK_TO_RELIABILITY = {0: 'LOW', 1: 'MEDIUM', 2: 'HIGH'}
_new_entries = []
for _e in list(${store}.observations):
    _env = _get_envelope(_e.source)
    if _env is not None:
        _cur_rank = _RELIABILITY_RANKS[_e.reliability]
        _cap_rank = _RELIABILITY_RANKS[_env.max_conclusion_reliability]
        if _cur_rank > _cap_rank:
            from dataclasses import replace as _dc_replace
            _e = _dc_replace(_e, reliability=_RANK_TO_RELIABILITY[_cap_rank])
    _new_entries.append(_e)
${store}.observations = _new_entries
if isinstance(${diagnostics}, dict):
    ${diagnostics}.setdefault("verification_health", {})["feasibility"] = 1.0
`
}

export function updateWorldModel(node: Node, worldModel: string, store: string, model = 'gpt-4o-mini'): string {
  const config = configOf(node)
  const threshold = get(config, 'reliability_threshold', 'HIGH')
  if (get<string>(config, 'integration_mode', '') !== 'infer_beliefs') return `from harness.world_model_ops import integrate_evidence as _integrate_evidence
from harness.world_model_ops import recompute_belief_health as _recompute_belief_health
from harness.diagnostics import Diagnostics as _Diagnostics
_obs_before = len(${worldModel}.observations)
_integrate_evidence(${store}, ${worldModel}, reliability_threshold=${repr(threshold)})
_recompute_belief_health(${worldModel}, _Diagnostics())
from harness.world_model_ops import bump_generation as _bump_generation
_bump_generation(${worldModel})
_new_obs_dicts = [{'id': _o.id, 'content': _o.content, 'source': _o.source} for _o in ${worldModel}.observations[_obs_before:]]
`
  return `from harness.world_model_ops import integrate_evidence as _integrate_evidence
from harness.world_model_ops import recompute_belief_health as _recompute_belief_health
from harness.diagnostics import Diagnostics as _Diagnostics
_obs_before = len(${worldModel}.observations)
_integrate_evidence(${store}, ${worldModel}, reliability_threshold=${repr(threshold)})
_recompute_belief_health(${worldModel}, _Diagnostics())
from harness.world_model_ops import bump_generation as _bump_generation
_bump_generation(${worldModel})
_new_obs_dicts = [{'id': _o.id, 'content': _o.content, 'source': _o.source} for _o in ${worldModel}.observations[_obs_before:]]
if _new_obs_dicts:
    _ib_llm = _make_llm(${repr(model)}, temperature=0)
    _ib_obs_text = '\\n'.join('- [' + _o['id'] + '] ' + (_o.get('content') or '') for _o in _new_obs_dicts)
    _ib_prompt = (
        'From these observations, infer up to 3 high-confidence beliefs '
        'directly and reliably derivable from them. Each belief must cite the observation '
        'ID(s) it comes from.\\n\\n'
        'Observations:\\n' + _ib_obs_text + '\\n\\n'
        'Respond with JSON only: {"beliefs": [{"statement": "...", "confidence": 0.0, "derived_from": ["obs-id"]}]}'
    )
    try:
        _ib_resp = _invoke_with_trace('infer_beliefs', ${repr(model)}, _ib_llm, [HumanMessage(content=_ib_prompt)])
        _ib_raw = str(getattr(_ib_resp, 'content', '') or '').strip()
        _ib_raw = re.sub(r'\`\`\`\\w*|\`\`\`', '', _ib_raw).strip()
        _ib_parsed = json.loads(_ib_raw)
        from harness.world_model import Belief as _Belief
        import uuid as _ib_uuid
        for _ib in (_ib_parsed.get('beliefs') or []):
            _ib_src = _ib.get('derived_from') or []
            if _ib.get('statement') and _ib_src:
                ${worldModel}.add_belief(_Belief(
                    id=f'belief-{_ib_uuid.uuid4().hex[:8]}',
                    statement=_ib['statement'],
                    confidence=float(_ib.get('confidence', 0.6)),
                    derived_from=_ib_src,
                ))
    except Exception:
        pass
`
}

export function worldModelNode(node: Node, worldModel: string, out = 'wm_snapshot'): string {
  const max = str(get(configOf(node), 'max_beliefs_shown', 10))
  return `_wm_beliefs = list(${worldModel}.beliefs)[:${max}]
${out} = {
    "generation_id": ${worldModel}.generation_id,
    "belief_count": len(${worldModel}.beliefs),
    "observation_count": len(${worldModel}.observations),
    "contradiction_count": len(${worldModel}.contradictions),
    "beliefs": _wm_beliefs,
}
`
}

export function hypothesisSet(node: Node, worldModel: string, store: string, hypotheses = 'hypothesis_set', out = 'hypothesis_result'): string {
  const max = str(get(configOf(node), 'max_hypotheses_shown', 5))
  return `from harness.failure_modes import FailureDiagnostics as _FailureDiagnostics
from harness.failure_modes import build_default_library as _build_default_library
from harness.hypothesis import generate_update_hypotheses as _generate_update_hypotheses
from harness.hypothesis import compute_diversity_score as _compute_diversity_score
from harness.hypothesis import HypothesisSet as _HypothesisSet
from harness.memory import MemoryState as _MemoryState
if ${hypotheses} is None:
    ${hypotheses} = _HypothesisSet()
_generate_update_hypotheses(${worldModel}, ${store}, ${hypotheses}, _FailureDiagnostics(failure_mode_library=_build_default_library()), _MemoryState())
_diversity_score = _compute_diversity_score(${hypotheses})
${out} = {
    "active_count": len(${hypotheses}.active),
    "eliminated_count": len(${hypotheses}.eliminated),
    "diversity_score": _diversity_score,
    "top_hypotheses": list(${hypotheses}.active)[:${max}],
}
`
}

export function controlState(_node: Node, diagnostics: string, worldModel: string, controlStateVar = 'control_state'): string {
  return `from harness.control_state import resolve_control_state as _resolve_control_state
${controlStateVar} = _resolve_control_state(${diagnostics}, ${worldModel})
`
}

export function taskGraph(_node: Node, graph: string, out = 'task_graph_result'): string {
  return `from harness.task_graph import validate_task_graph as _validate_task_graph
from harness.task_graph import select_unblocked_leaf as _select_unblocked_leaf
_tg_errors = _validate_task_graph(${graph})
_next_task = _select_unblocked_leaf(${graph})
${out} = {
    "validation_errors": _tg_errors,
    "next_task": _next_task,
}
`
}

export function verificationGate(node: Node, result: string, manifest: string, criteria = 'success_criteria', assumptions = 'assumptions', risk = 'task_risk', out = 'verify_result', store?: string, worldModel?: string): string {
  const inputs = `${store ? `    evidence_store=${store},\n` : ''}${worldModel ? `    world_model=${worldModel},\n` : ''}`
  const enabled = get<unknown[] | null>(configOf(node), 'enabled_layers', null)
  if (enabled === null) return `from harness.verification import verify as _verify
from harness.verification import VerificationResult as _VerificationResult
_full_vr = _verify(
    ${result}, ${criteria}, ${assumptions},
    ${manifest}, ${risk},
${inputs})
${out} = _full_vr
`
  // Python takes whatever it can iterate: a list, the characters of a string; a falsy value gives the empty set
  if (truthy(enabled) && !Array.isArray(enabled) && typeof enabled !== 'string') throw new SpecError('verification_gate enabled_layers must be a list')
  const listed: unknown[] = truthy(enabled) ? [...(enabled as unknown[] | string)] : []
  const layers = listed.length ? `{${[...new Set(listed)].map(repr).join(', ')}}` : 'set()'
  return `from harness.verification import verify as _verify
from harness.verification import VerificationResult as _VerificationResult
from harness.verification import LAYER_TIER as _LAYER_TIER
_full_vr = _verify(
    ${result}, ${criteria}, ${assumptions},
    ${manifest}, ${risk},
${inputs})
_enabled_layers = ${layers}
_filtered = [lr for lr in _full_vr.layer_results if lr.layer in _enabled_layers]
${out} = _VerificationResult(
    layer_results=_filtered,
    has_critical_failure=any(lr.status == 'FAIL' for lr in _filtered),
    adversarial_passed=_full_vr.adversarial_passed,
    critical_failure_tiers={_LAYER_TIER.get(lr.layer, 'mechanical') for lr in _filtered if lr.status == 'FAIL'},
)
`
}

export function recovery(node: Node, strategy = 'strategy_state'): string {
  const config = configOf(node)
  if (truthy(get(config, 'read_only', false))) return `from harness.recovery import StrategyState as _StrategyState
from harness.recovery import STRATEGY_ORDER as _STRATEGY_ORDER
if ${strategy} is None:
    ${strategy} = _StrategyState()
`
  const override = get(config, 'strategy_order_override', null)
  if (truthy(override)) return `from harness.recovery import StrategyState as _StrategyState
from harness.recovery import STRATEGY_ORDER as _STRATEGY_ORDER
_node_strategy_order = ${repr(override)}
if ${strategy} is None or ${strategy}.current_strategy not in _node_strategy_order:
    ${strategy} = _StrategyState(current_strategy=_node_strategy_order[0])
else:
    _vr_failed = (state.get('verification_result') or {}).get('failed_layers') or []
    if _vr_failed:
        from harness.recovery import switch_strategy as _switch_strategy
        ${strategy} = _switch_strategy(${strategy}, reason='; '.join(_vr_failed), failure_class='verification_failure', order=_node_strategy_order)
`
  return `from harness.recovery import StrategyState as _StrategyState
from harness.recovery import STRATEGY_ORDER as _STRATEGY_ORDER
_node_strategy_order = list(_STRATEGY_ORDER)
if ${strategy} is None or ${strategy}.current_strategy not in _node_strategy_order:
    ${strategy} = _StrategyState(current_strategy=_node_strategy_order[0])
else:
    _vr_failed = (state.get('verification_result') or {}).get('failed_layers') or []
    if _vr_failed:
        from harness.recovery import switch_strategy as _switch_strategy
        ${strategy} = _switch_strategy(${strategy}, reason='; '.join(_vr_failed), failure_class='verification_failure', order=_node_strategy_order)
`
}

export function evidenceStore(_node: Node, store = 'evidence_store', manifest = 'tool_manifest'): string {
  return `from harness.evidence import EvidenceStore as _EvidenceStore
from harness.tool_manifest import build_manifest as _build_manifest
if ${store} is None:
    ${store} = _EvidenceStore()
if ${manifest} is None:
    ${manifest} = _build_manifest()
`
}

export function experienceStore(_node: Node, store = 'experience_store', strategy = 'strategy_state', out = 'warm_start_result'): string {
  return `from harness.experience_store import warm_start as _warm_start
from harness.experience_store import WarmStartResult as _WarmStartResult
if ${store} is not None and getattr(${store}, 'available', False):
    ${out} = _warm_start(
        ${store}, ${strategy},
        None, None, None, None,
    )
else:
    ${out} = _WarmStartResult(loaded=False)
`
}

export function reviewerPass(_node: Node, worldModel = 'world_model', graph = 'task_graph', hypotheses = 'hypothesis_set', out = 'reviewer_result', failures = '_FailureDiagnostics()', diagnostics = '_Diagnostics()', store = '_EvidenceStore()'): string {
  return `from harness.belief_graph import BeliefDepGraph as _BeliefDepGraph
from harness.belief_graph import DepGraphBudget as _DepGraphBudget
from harness.diagnostics import Diagnostics as _Diagnostics
from harness.evidence import EvidenceStore as _EvidenceStore
from harness.failure_modes import FailureDiagnostics as _FailureDiagnostics
from harness.reviewer import PropagationQueue as _PropagationQueue
from harness.reviewer import reviewer_pass as _reviewer_pass
${out} = _reviewer_pass(
    ${worldModel},
    [],
    ${failures},
    _BeliefDepGraph(),
    _DepGraphBudget(),
    ${hypotheses},
    ${graph},
    ${diagnostics},
    ${store},
    _PropagationQueue(),
)
_tasks_reopened = bool(${out}.reopened_task_ids)
`
}

export function processConcept(node: Node, harnessMeta: string): string {
  const conceptId = get(configOf(node), 'concept_id', '')
  return `if hasattr(${harnessMeta}, 'process_concept_id'):
    ${harnessMeta}.process_concept_id = ${repr(conceptId)}
elif isinstance(${harnessMeta}, dict):
    ${harnessMeta}['process_concept_id'] = ${repr(conceptId)}
`
}
