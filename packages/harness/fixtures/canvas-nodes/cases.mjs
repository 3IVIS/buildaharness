// The cases of the node-level differential: each runs one harness canvas node's Python text on Python harness state
// (regenerate.mjs) and its TypeScript function on the same state (canvas-nodes.test.ts). `init` sets harness
// structures in their to_dict() shape (Python fills the rest in); `flow` is the flow state the node reads.
const T0 = '2025-01-01T00:00:00+00:00'
const ev = (id, obs, reliability, source = 'web', evidence_type = 'OBSERVATION', freshness = T0) => ({ id, obs, reliability, source, evidence_type, freshness })
const store = (...observations) => ({ observations })
const obs = (id, content, source = 'web') => ({ id, content, source, recorded_at: T0 })
const belief = (id, statement, confidence, derived_from = ['o1']) => ({ id, statement, confidence, derived_from, supporting_evidence: [], reliability: '', recorded_at: T0 })
const task = (id, status = 'PENDING', risk_level = 'LOW', depends_on = []) => ({ id, description: `do ${id}`, status, risk_level, depends_on, parallel_write_domains: [], abstraction_level: 1, assigned_strategy: null })
const contradiction = (id, severity, ids = ['b1']) => ({ id, type: 'pairwise', severity, scope: 'global', description: `${severity} clash`, involved_belief_ids: ids })
const strategy = (current_strategy, switch_count = 0) => ({ current_strategy, switch_count })
const fresh = (generation_id) => ({ generation_id })

export const CASES = []
const add = (type, name, config, flow = {}, init = {}, extra = {}) => CASES.push({ type, name: `${type}: ${name}`, config, flow, init, ...extra })

// ── gather_evidence ──
add('gather_evidence', 'defaults: tool output as an observation', {}, { tool_output: 'hello' })
add('gather_evidence', 'falls back to the input key', {}, { input: 'from input' })
add('gather_evidence', 'nothing to read: empty text', {}, {})
add('gather_evidence', 'a falsy tool output falls back to the input', {}, { tool_output: 0, input: 'x' })
add('gather_evidence', 'grep caps an inference at LOW', { source_tool: 'grep', evidence_type: 'INFERENCE' }, { tool_output: 'found' })
add('gather_evidence', 'linter caps at MEDIUM', { source_tool: 'linter' }, { tool_output: 'ok' })
add('gather_evidence', 'type_checker caps at MEDIUM', { source_tool: 'type_checker' }, { tool_output: 'ok' })
add('gather_evidence', 'unit_test_runner is HIGH', { source_tool: 'unit_test_runner' }, { tool_output: 'ok' })
add('gather_evidence', 'an unknown tool is HIGH', { source_tool: 'web' }, { tool_output: 'ok' })
add('gather_evidence', 'reliability_override wins over the envelope', { source_tool: 'unit_test_runner', reliability_override: 'LOW' }, { tool_output: 'ok' })
add('gather_evidence', 'a dict output is stored as its Python text', {}, { tool_output: { a: 1, b: [1, 2], c: null, d: true, e: "it's" } })
add('gather_evidence', 'a list and a number', {}, { tool_output: ['a', 'b'] })
add('gather_evidence', 'appends to what the store holds', {}, { tool_output: 'second' }, { evidence_store: store(ev('e0', 'first', 'HIGH')) })
add('gather_evidence', 'SYSTEM_ERROR through a LOW envelope raises', { source_tool: 'grep', evidence_type: 'SYSTEM_ERROR' }, { tool_output: 'boom' })
add('gather_evidence', 'SYSTEM_ERROR with a HIGH source is kept', { source_tool: 'unit_test_runner', evidence_type: 'SYSTEM_ERROR' }, { tool_output: 'boom' })
add('gather_evidence', 'SYSTEM_ERROR with an override below HIGH raises', { reliability_override: 'MEDIUM', evidence_type: 'SYSTEM_ERROR' }, { tool_output: 'boom' })

// ── apply_tool_reliability ──
const mixed = store(
  ev('a', 'inferred from grep', 'HIGH', 'grep', 'INFERENCE'),
  ev('b', 'observed by grep', 'HIGH', 'grep', 'OBSERVATION'),
  ev('c', 'inferred by linter', 'MEDIUM', 'linter', 'INFERENCE'),
  ev('d', 'inferred by an unknown tool', 'HIGH', 'web', 'INFERENCE'),
  ev('e', 'low already', 'LOW', 'grep', 'INFERENCE'),
  ev('f', 'inferred by linter high', 'HIGH', 'linter', 'INFERENCE'),
)
add('apply_tool_reliability', 'inferences only (default)', {}, {}, { evidence_store: mixed })
add('apply_tool_reliability', 'apply_to all', { apply_to: 'all' }, {}, { evidence_store: mixed })
add('apply_tool_reliability', 'any other apply_to means all', { apply_to: 'everything' }, {}, { evidence_store: mixed })
add('apply_tool_reliability', 'empty store', {}, {}, { evidence_store: store() })
add('apply_tool_reliability', 'does not touch feasibility', {}, {}, { evidence_store: mixed, diagnostics: { verification_health: { strength: 1, feasibility: 0.4 } } }, { })

// ── update_world_model ──
const storeMix = store(ev('h1', 'high one', 'HIGH'), ev('m1', 'medium one', 'MEDIUM'), ev('l1', 'low one', 'LOW'))
add('update_world_model', 'default threshold HIGH', {}, {}, { evidence_store: storeMix })
add('update_world_model', 'threshold MEDIUM', { reliability_threshold: 'MEDIUM' }, {}, { evidence_store: storeMix })
add('update_world_model', 'threshold LOW', { reliability_threshold: 'LOW' }, {}, { evidence_store: storeMix })
add('update_world_model', 'an unknown threshold means HIGH', { reliability_threshold: 'BOGUS' }, {}, { evidence_store: storeMix })
add('update_world_model', 'ids already observed are skipped', {}, {}, { evidence_store: storeMix, world_model: { observations: [obs('h1', 'high one')], generation_id: 4 } })
add('update_world_model', 'empty store only bumps the generation', {}, {}, { evidence_store: store(), world_model: fresh(2) })
add('update_world_model', 'read_only still changes the model but adds nothing to the flow', { read_only: true }, {}, { evidence_store: storeMix })
add('update_world_model', 'merges into the flow snapshot and keeps its other keys', {}, { world_model_state: { custom: 'kept', generation_id: 99 } }, { evidence_store: storeMix })
add('update_world_model', 'seeds an empty model from the snapshot (turn 2+)', {}, { world_model_state: { generation_id: 7, observations: [obs('s1', 'earlier')], beliefs: [], assumptions: ['a1'], contradictions: [], environment_change_log: [], completeness_flags: {}, stale_flags: {} } }, { evidence_store: storeMix })
add('update_world_model', 'does not seed when the model already has a belief', {}, { world_model_state: { generation_id: 7, observations: [obs('s1', 'earlier')] } }, { evidence_store: storeMix, world_model: { beliefs: [belief('b0', 'known', 0.9)] } })
add('update_world_model', 'a snapshot without observations is not a snapshot', {}, { world_model_state: { generation_id: 7 } }, { evidence_store: storeMix })
add('update_world_model', 'a flow that replaces observations (appends: false)', {}, { observations: [{ id: 'old', content: 'old', source: 'x' }] }, { evidence_store: storeMix }, { appends: false })
add('update_world_model', 'belief health follows beliefs, staleness and contradictions', {}, {}, { evidence_store: storeMix, world_model: { beliefs: [belief('b1', 'one', 0.5), belief('b2', 'two', 1)], stale_flags: { b1: true }, contradictions: [contradiction('c1', 'LOW')] } })
add('update_world_model', 'an unparseable freshness becomes now', {}, {}, { evidence_store: store(ev('x1', 'odd', 'HIGH', 'web', 'OBSERVATION', 'not a time')) })
const goodBeliefs = '```json\n{"beliefs": [{"statement": "the sky is blue", "confidence": 0.8, "derived_from": ["h1"]}, {"statement": "no source", "confidence": 0.9, "derived_from": []}, {"statement": "string confidence", "confidence": "0.7", "derived_from": ["h1"]}, {"statement": "default confidence", "derived_from": ["h1"]}]}\n```'
add('update_world_model', 'infer_beliefs adds the ones that cite an observation', { integration_mode: 'infer_beliefs' }, {}, { evidence_store: storeMix }, { llm: goodBeliefs })
add('update_world_model', 'infer_beliefs with a custom model name', { integration_mode: 'infer_beliefs' }, {}, { evidence_store: storeMix }, { llm: '{"beliefs": []}', model: 'claude-x' })
add('update_world_model', 'infer_beliefs: a reply that is not JSON adds nothing', { integration_mode: 'infer_beliefs' }, {}, { evidence_store: storeMix }, { llm: 'I think so' })
add('update_world_model', 'infer_beliefs: a failing call adds nothing', { integration_mode: 'infer_beliefs' }, {}, { evidence_store: storeMix }, { llm: 'RAISE' })
add('update_world_model', 'infer_beliefs: a bad item ends the loop, earlier ones stay', { integration_mode: 'infer_beliefs' }, {}, { evidence_store: storeMix }, { llm: '{"beliefs": [{"statement": "ok", "confidence": 0.5, "derived_from": ["h1"]}, "oops", {"statement": "late", "derived_from": ["h1"]}]}' })
add('update_world_model', 'infer_beliefs: no new observation, no call', { integration_mode: 'infer_beliefs' }, {}, { evidence_store: store() }, { llm: goodBeliefs })

// ── world_model ──
const beliefs3 = [belief('b1', 'one', 0.9), belief('b2', 'two', 0.8), belief('b3', 'three', 0.7)]
add('world_model', 'shows up to max_beliefs_shown', { max_beliefs_shown: 2 }, {}, { world_model: { generation_id: 3, observations: [obs('o1', 'x')], beliefs: beliefs3, contradictions: [contradiction('c1', 'LOW')] } })
add('world_model', 'default shows ten', {}, {}, { world_model: { beliefs: beliefs3 } })
add('world_model', 'zero shows none', { max_beliefs_shown: 0 }, {}, { world_model: { beliefs: beliefs3 } })
add('world_model', 'a negative count drops from the end', { max_beliefs_shown: -1 }, {}, { world_model: { beliefs: beliefs3 } })

// ── hypothesis_set ──
const errEvidence = store(ev('e1', 'TypeError: cannot read property of undefined', 'HIGH', 'execution_engine'), ev('e2', 'request timeout after 30s', 'MEDIUM', 'web'))
add('hypothesis_set', 'empty model and store', {}, {}, {})
add('hypothesis_set', 'observations and beliefs give hypotheses', {}, {}, { evidence_store: errEvidence, world_model: { observations: [obs('o1', 'TypeError: x is undefined'), obs('o2', 'timeout while calling service')], beliefs: [belief('b1', 'the service is slow', 0.6)] } })
add('hypothesis_set', 'max_hypotheses_shown 1', { max_hypotheses_shown: 1 }, {}, { evidence_store: errEvidence, world_model: { observations: [obs('o1', 'TypeError: x is undefined')], beliefs: [belief('b1', 'a belief', 0.6)] } })
add('hypothesis_set', 'a contradiction naming a hypothesis eliminates it', {}, {}, { hypothesis_set: { active: [{ id: 'h-old', explanation: 'old guess', confidence: 0.4, predicted_observations: [], discriminating_evidence: [], generation_sources: ['symptom_inference'], diversity_score: 0 }], eliminated: [], elimination_policy: { conditions: ['contradicting_evidence', 'prediction_failure_count'], retention_k: 10, floor: 0.05 } }, world_model: { contradictions: [{ ...contradiction('c1', 'HIGH'), description: 'h-old is refuted' }] } })

// ── control_state ──
add('control_state', 'a fresh run is allowed', {}, {}, {})
add('control_state', 'weak belief health blocks', {}, {}, { diagnostics: { belief_health: { freshness: 0.1, consistency: 0.1, support: 0.1 } } })
add('control_state', 'a coverage gap makes it cautious', {}, {}, { diagnostics: { coverage_health: { symptom_coverage: 0.3, explanation_coverage: 0.5 } } })
add('control_state', 'a coverage gap and a pending verdict', {}, {}, { diagnostics: { coverage_health: { symptom_coverage: 0.3, explanation_coverage: 0.5 } }, pending_reviewer_verdict: { severity: 'HIGH', lens: 'reviewer', summary: 'stop and check' } })
add('control_state', 'a system-breaking contradiction blocks', {}, {}, { world_model: { beliefs: [belief('b1', 'one', 0.5)], contradictions: [contradiction('c1', 'SYSTEM_BREAKING')] } })
add('control_state', 'a pending MEDIUM verdict makes it cautious and is consumed', {}, {}, { pending_reviewer_verdict: { severity: 'MEDIUM', lens: 'reviewer', summary: 'check the totals' } })
add('control_state', 'a pending HIGH verdict', {}, {}, { pending_reviewer_verdict: { severity: 'HIGH', lens: 'adversarial', summary: 'a challenge stands' } })
add('control_state', 'a pending LOW verdict is consumed without effect', {}, {}, { pending_reviewer_verdict: { severity: 'LOW', lens: 'implementer', summary: 'minor' } })
add('control_state', 'read_only still stores the control state on the run', { read_only: true }, {}, { diagnostics: { belief_health: { freshness: 0.1, consistency: 0.1, support: 0.1 } } })
add('control_state', 'generation follows the world model', {}, {}, { world_model: fresh(5) })

// ── task_graph_node ──
add('task_graph_node', 'empty graph', {}, {}, {})
add('task_graph_node', 'the highest-risk ready task is next', {}, {}, { task_graph: { tasks: [task('t1', 'PENDING', 'LOW'), task('t2', 'PENDING', 'HIGH'), task('t3', 'PENDING', 'MEDIUM')], conflict_probability_cache: {}, changed: false } })
add('task_graph_node', 'a task waits for its dependencies', {}, {}, { task_graph: { tasks: [task('t1', 'PENDING', 'HIGH', ['t0']), task('t0', 'RUNNING', 'LOW')], conflict_probability_cache: {}, changed: false } })
add('task_graph_node', 'unknown dependencies are reported', {}, {}, { task_graph: { tasks: [task('t1', 'PENDING', 'LOW', ['ghost', 'phantom'])], conflict_probability_cache: {}, changed: false } })
add('task_graph_node', 'everything complete: no next task', {}, {}, { task_graph: { tasks: [task('t1', 'COMPLETE')], conflict_probability_cache: {}, changed: false } })

// ── verification_gate ──
add('verification_gate', 'a result passes the layers that can run', {}, { result: { ok: true } }, {})
add('verification_gate', 'no result key in the flow: {}', {}, {}, {})
add('verification_gate', 'a null result fails the syntax layer', {}, { result: null }, {})
add('verification_gate', 'result_key reads another flow key', { result_key: 'response_draft' }, { response_draft: 'draft text' }, {})
add('verification_gate', 'result_key that is empty keeps result', { result_key: 'response_draft' }, { response_draft: '', result: { kept: 1 } }, {})
add('verification_gate', 'enabled_layers keeps those layers only', { enabled_layers: ['consistency', 'syntax'] }, { result: null }, {})
add('verification_gate', 'enabled_layers that leave out the failing layer', { enabled_layers: ['consistency'] }, { result: null }, {})
add('verification_gate', 'an empty enabled_layers runs none', { enabled_layers: [] }, { result: null }, {})
add('verification_gate', 'enabled_layers as text iterates its characters', { enabled_layers: 'syntax' }, { result: null }, {})
add('verification_gate', 'a HIGH contradiction fails consistency', {}, { result: { ok: true } }, { world_model: { beliefs: [belief('b1', 'one', 0.5)], contradictions: [contradiction('c1', 'HIGH')] } })
add('verification_gate', 'the recovery cap bypasses a failure', {}, { result: null }, { strategy_state: strategy('TRACE_EXEC', 2) })
add('verification_gate', 'one switch does not bypass', {}, { result: null }, { strategy_state: strategy('TRACE_EXEC', 1) })
add('verification_gate', 'evidence and assumptions are checked', {}, { result: { ok: true } }, { evidence_store: store(ev('e1', 'seen', 'HIGH'), ev('e2', 'seen again', 'MEDIUM')), world_model: { assumptions: ['users are online'] } })
add('verification_gate', 'one item of evidence is not enough', {}, { result: { ok: true } }, { evidence_store: store(ev('e1', 'seen', 'HIGH')) })

// ── recovery_node ──
const failed = { verification_result: { failed_layers: ['syntax', 'consistency'], passed: false } }
add('recovery_node', 'no failure: stays on the first strategy', {}, {}, {})
add('recovery_node', 'a failure switches to the next strategy', {}, failed, { strategy_state: strategy('DIRECT_EDIT') })
add('recovery_node', 'the hint names the strategy and the layers', {}, failed, { strategy_state: strategy('TRACE_EXEC', 1) })
add('recovery_node', 'at the cap the response is accepted', {}, failed, { strategy_state: strategy('BROADER_SEARCH', 2) })
add('recovery_node', 'at the cap without a failure there is no hint', {}, {}, { strategy_state: strategy('BROADER_SEARCH', 2) })
add('recovery_node', 'the last strategy stays', {}, failed, { strategy_state: strategy('ESCALATE', 0) })
add('recovery_node', 'read_only leaves the strategy and returns nothing', { read_only: true }, failed, { strategy_state: strategy('DIRECT_EDIT') })
add('recovery_node', 'a custom order starts at its first entry', { strategy_order_override: ['PLAN', 'ACT', 'ASK'] }, {}, { strategy_state: strategy('DIRECT_EDIT', 1) })
add('recovery_node', 'a custom order advances on a failure', { strategy_order_override: ['PLAN', 'ACT', 'ASK'] }, { verification_result: { failed_layers: ['unit'] } }, { strategy_state: strategy('PLAN') })
add('recovery_node', 'a custom order has its own last entry', { strategy_order_override: ['PLAN', 'ACT'] }, { verification_result: { failed_layers: ['unit'] } }, { strategy_state: strategy('ACT', 1) })
add('recovery_node', 'an empty override means the default order', { strategy_order_override: [] }, failed, { strategy_state: strategy('DIRECT_EDIT') })
add('recovery_node', 'a verification_result without failed layers', {}, { verification_result: { passed: true } }, { strategy_state: strategy('DIRECT_EDIT') })

// ── evidence_store_node ──
add('evidence_store_node', 'builds a manifest when there is none (no tool found)', {}, {}, {})
add('evidence_store_node', 'builds a manifest from the tools found', {}, {}, {}, { tools_found: ['grep', 'pytest', 'pyright'] })
add('evidence_store_node', 'keeps a manifest the run already has', {}, {}, { tool_manifest: { entries: { grep: { tool_name: 'grep', available: true, fallback_tool: null } } } }, { tools_found: ['ruff'] })

// ── experience_store_node ──
add('experience_store_node', 'no store: nothing loaded', {}, {}, {})
add('experience_store_node', 'an unavailable store: nothing loaded', {}, {}, { experience_store: 'unavailable' })
add('experience_store_node', 'an empty store keeps the order', {}, {}, { experience_store: { strategy_weights: {}, class_priors: {} } })
add('experience_store_node', 'a store with class priors raises (no failure diagnostics are passed)', {}, {}, { experience_store: { strategy_weights: {}, class_priors: { flaky: 0.5 } } })
add('experience_store_node', 'a store with weights raises (no decay budget is passed)', {}, {}, { experience_store: { strategy_weights: { 'TRACE_EXEC:flaky': 3 }, class_priors: {} } })

// ── reviewer_pass ──
add('reviewer_pass', 'an empty run', {}, {}, {})
add('reviewer_pass', 'an unresolved HIGH contradiction becomes the pending verdict', {}, {}, { world_model: { observations: [obs('o1', 'x')], beliefs: [belief('b1', 'one', 0.9), belief('b2', 'two', 0.8)], contradictions: [contradiction('c1', 'HIGH', ['b1', 'b2'])] } })
add('reviewer_pass', 'a finding that names a finished task reopens it', {}, {}, { world_model: { beliefs: [belief('b1', 'one', 0.9), belief('b2', 'two', 0.8)], contradictions: [{ ...contradiction('c1', 'HIGH', ['b1', 'b2']), description: 'HIGH clash around write-report' }] }, task_graph: { tasks: [task('write-report', 'COMPLETE'), task('other', 'COMPLETE')], conflict_probability_cache: {}, changed: false } })
add('reviewer_pass', 'a clean model leaves an earlier pending verdict alone', {}, {}, { pending_reviewer_verdict: { severity: 'MEDIUM', lens: 'reviewer', summary: 'earlier' }, world_model: { beliefs: [belief('b1', 'one', 0.9)] } })
add('reviewer_pass', 'beliefs and observations feed the hypotheses', {}, {}, { evidence_store: errEvidence, world_model: { observations: [obs('o1', 'TypeError: x is undefined')], beliefs: [belief('b1', 'a guess', 0.4)] }, diagnostics: { belief_health: { freshness: 0.8, consistency: 0.9, support: 0.7 } } })

// ── process_concept ──
add('process_concept', 'a registered concept seeds the task graph', { concept_id: 'debug_test_failure' }, {}, {})
add('process_concept', 'seeding is idempotent', { concept_id: 'debug_test_failure' }, {}, { task_graph: { tasks: [task('debug_test_failure:reproduce')], conflict_probability_cache: {}, changed: false } })
add('process_concept', 'another bundled concept', { concept_id: 'implement_feature' }, {}, {})
add('process_concept', 'an unregistered concept only names itself', { concept_id: 'no-such-concept' }, {}, {})
add('process_concept', 'no concept id: the id is the empty text', {}, {}, {})
add('process_concept', 'tasks of other work are kept', { concept_id: 'code_review' }, {}, { task_graph: { tasks: [task('mine', 'RUNNING', 'HIGH')], conflict_probability_cache: {}, changed: false } })

// ── the action gate the acting nodes call first ──
const blockedModel = { beliefs: [belief('b1', 'one', 0.5)], contradictions: [contradiction('c1', 'SYSTEM_BREAKING')], generation_id: 3 }
add('action_gate', 'a run whose control state is current passes', {}, {}, { control_state: { generation_id: 1, permission: 'ALLOW', execution_mode: 'NORMAL', escalation: 'NONE', escalation_reason: null, block_mask: [], notes: [] } }, { kind: 'action_gate', node_id: 'call_model' })
add('action_gate', 'a fresh run passes', {}, {}, {}, { kind: 'action_gate', node_id: 'call_model' })
add('action_gate', 'a stale control state is resolved again and passes', {}, {}, { world_model: fresh(4) }, { kind: 'action_gate', node_id: 'call_model' })
add('action_gate', 'DENY halts', {}, {}, { world_model: blockedModel, control_state: { generation_id: 3, permission: 'DENY', execution_mode: 'RECOVERY', escalation: 'SYSTEM_BREAKING', escalation_reason: 'SYSTEM_BREAKING', block_mask: [], notes: [] } }, { kind: 'action_gate', node_id: 'call_model' })
add('action_gate', 'DENY with a block mask names the blocked dimensions', {}, {}, { world_model: fresh(2), control_state: { generation_id: 2, permission: 'DENY', execution_mode: 'RECOVERY', escalation: 'NONE', escalation_reason: null, block_mask: [{ dimension: 'belief_health.consistency', value: 0.1, recovery_action_class: 'RESOLVE_CONTRADICTION' }, { dimension: 'coverage_health.symptom_coverage', value: 0.2, recovery_action_class: 'GATHER_EVIDENCE' }], notes: [] } }, { kind: 'action_gate', node_id: "it's" })
add('action_gate', 'HUMAN_REQUIRED halts even when allowed', {}, {}, { control_state: { generation_id: 1, permission: 'ALLOW', execution_mode: 'NORMAL', escalation: 'HUMAN_REQUIRED', escalation_reason: 'HUMAN_REQUIRED', block_mask: [], notes: [] } }, { kind: 'action_gate', node_id: 'send_mail' })
add('action_gate', 'a stale DENY is resolved again from the run', {}, {}, { world_model: { ...blockedModel, generation_id: 4 }, control_state: { generation_id: 3, permission: 'DENY', execution_mode: 'RECOVERY', escalation: 'NONE', escalation_reason: null, block_mask: [], notes: [] } }, { kind: 'action_gate', node_id: 'call_model' })
