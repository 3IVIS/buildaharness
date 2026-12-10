# Retiring local mode: the plan to execute on an owner yes

> **Historical.** This plan has since been carried out: local mode was retired on 2026-12-10 (see
> [service-mode-differences.md](service-mode-differences.md)). The status line below is the state when the plan was written.

Status: **prepared, not executed** (2026-12-10). Nothing in it has been done except the three additions of the preparation
batch (the tests named in `docs/service-mode-differences.md`, "Retiring local mode: test disposition"). No Python module is
deleted, no default changed, no test removed. Every number below was measured on branch
`worktree-agent-a89cfaae8b6f3c101` at the commit that adds this file.

What "local mode" is: the compiler mode `harnessNodes: 'local'` (adapter: `HARNESS_NODES_MODE=local`, and the `auto`
fallback), in which the harness canvas nodes of LangGraph, CrewAI and Microsoft Agent Framework flows are generated as
Python that imports `harness.*` and runs in the flow's process. Service mode is the default since 2026-12-09 (`auto`).
Retiring local mode lets 11 Python modules go (`docs/service-mode-differences.md`, "What retiring local mode would let the
Python harness lose"). The 43 other modules stay (private planner, `loop.py`, `policy.py`).

## Decisions the owner has to make first

1. **Retire local mode at all.** Consequence: a flow with harness nodes needs the node service (`NODE_SERVICE_URL`,
   `NODE_SERVICE_SECRET`) to compile and to run; without it the compile fails with a message naming them (today `auto`
   degrades to local with one warning). `HARNESS_NODES_MODE` disappears, and so does the rollback of
   `docs/deployment.md` ("Rolling back to the Python harness"). Flows without harness nodes are unaffected.
2. **The TypeScript compiler library's default.** It is `local` today and the adapter always passes an explicit mode.
   Retiring local mode makes `service` the only mode: an embedder that calls `compileLangGraph(spec)` with harness nodes
   and no service gets generated code that calls a service. Accept, or keep a `harnessNodes` option that only accepts
   `'service'` (recommended: keep the option, one value, so callers do not break).
3. **Conformance after the live Python halves go.** `compare-runtime.mjs`, `compare-checkpoint.mjs` and the node-level
   fixtures of `risk`, `voi`, parallel merge and `learn_from_journal` lose their live Python side; their committed goldens
   (`goldens-runtime/` 71, `goldens-checkpoint/` 3, `goldens-nodes/` for the four families, about 40 fixtures) become the
   reference and stay checked by `check-goldens.mjs`. They can no longer be regenerated from Python, ever: say so in the
   README of `scripts/harness-conformance`.
4. **The 19 `retire` rows** of the disposition table (`on_node` hook, `plan_template` export, `action_dep_overlap`, ...).
   Each is a Python-only behaviour with no caller outside tests and no TypeScript twin.
5. **D5 (a) and (b) and D11** (read-only `harness_state()` snapshot; a flow that mutates the in-process state cannot be
   served): confirm, as the earlier ledger rows ask.
6. **Two files with no finished ledger row** that sit outside the 11 modules and are not part of this plan:
   `test_harness_p0.py` (`port/open`: the T20/T21 harness-state API tests have no other home) and
   `test_harness_state_schema.py` (no row). Decide their disposition before the Python harness as a whole goes; they do
   not block this plan.
7. **Preconditions** that the earlier plan already set (`docs/service-mode-differences.md`, "The default flip", item 5): one
   green CI run on the flipped default, and a check of the private tree. Run before commit K4:
   `grep -rnE "harness\.(runtime|checkpoint|execution|experience_learning|parallel_merge|process_tools|review_gate|risk|tool_reliability|voi|world_model_ops)\b|from \.(runtime|checkpoint|execution|experience_learning|parallel_merge|process_tools|review_gate|risk|tool_reliability|voi|world_model_ops) " adapter agents plugins 2>/dev/null`
   in the PRIVATE tree (`planner_api.py`, `agents/planner`, `loop.py`, `policy.py`). The import walk of 2026-12-10 said none;
   this is the check that it still holds.

## The 11 modules (3,253 lines)

| module | lines | imported (harness) by | `harness/__init__.py` lazy entries |
|---|---|---|---|
| `runtime` | 1,797 | none | `HarnessInitResult`, `HarnessRunOptions`, `HarnessRunResult`, `HarnessRuntime`, `initialize_harness_state` |
| `checkpoint` | 106 | `runtime` | none |
| `execution` | 331 | `runtime` | `ExecutionResult`, `ReversibilityStrategy`, `action_dep_overlap`, `execute`, `select_reversibility_strategy` |
| `experience_learning` | 97 | `runtime` | none |
| `parallel_merge` | 115 | `runtime` | `ParallelBranch`, `ReconcileResult`, `merge_world_models`, `reconcile_parallel_branches` |
| `process_tools` | 110 | none | `complete_step`, `get_current_step`, `list_processes`, `load_process` |
| `review_gate` | 387 | `runtime` | `DimensionResult`, `ReviewResult`, the five `check_*`, `review_proposed_change` (`apply_review_outcome` and `escalate_review_failure` are not exported by the package) |
| `risk` | 65 | `runtime` | `ModuleType`, `RiskEstimate`, `RiskLevel`, `RiskableAction`, `estimate_risk` |
| `tool_reliability` | 69 | `runtime` | `TOOL_RELIABILITY_ENVELOPES`, `ToolEnvelope`, `apply_tool_reliability`, `apply_tool_reliability_envelope`, `get_envelope` |
| `voi` | 68 | `runtime` | `HIGH_VOI_THRESHOLD`, `LOW_ADEQUACY_THRESHOLD`, `VOIResult`, `estimate_voi` |
| `world_model_ops` | 108 | `runtime` | `bump_generation`, `integrate_evidence`, `recompute_belief_health`, `update_world_model` |

## Order of commits

Each commit is green on its own and can be reverted alone (K4 last, so everything before it can be released first). Run
the checks of "Checks per commit" after each.

### K1. The package-free test file becomes the test file (no Python deleted)

- Delete `adapter/tests/test_generated_harness_export.py` (981 lines, 188 tests); its replacement
  `test_generated_harness_export_service.py` (187 tests) exists. Drop the old name from `ABSENT_NEEDS_HARNESS` and from
  the `service-mode-proof` file list in `.github/workflows/ci.yml`; update `docs/tests-and-scripts.md` row.
- `adapter/tests/service_mode.py`: delete `RunMirror`, `load_run`, `state_of`, `LazyRun`, `_ToolManifest`, `_STRUCTURES`,
  `current_run_id` stays (the new file uses it), `read_run` and `_call` stay. About 120 lines. This removes the two lazy
  `from harness.runtime import build_harness_run_state` (lines 274 and 333) and `harness.state_store` import.
- Ledger row `test_generated_harness_export.py`: `covered-by` `test_generated_harness_export_service.py`, status done
  (`scripts/test-ledger.json`).
- Checks: the service-mode-proof list, the `harness-absent-proof` list (add nothing: the new file is already in both),
  `test_service_mode_ledger.py`, `HARNESS_ABSENT=1 pytest` of the job's files.

### K2. Conformance without the live Python halves; the capture becomes frozen

- Delete `scripts/harness-conformance/run_py_runtime.py` (240), `run_py_checkpoint.py` (57), `compare-runtime.mjs` (49),
  `compare-checkpoint.mjs` (43) and their `runPy*` entries in `golden-kinds.mjs` (the lines 107, 145, 146); remove the CI
  steps "checkpoint cross-resume" and "runtime scenarios" (`ci.yml` lines 210-223). Goldens stay.
- `run_py_nodes.py` (168 lines): remove the four imports (lines 22, 27, 29, 31) and the branches `estimate_risk`,
  `estimate_voi`, `merge_world_models`, `reconcile_parallel_branches`, `learn_from_journal` (lines 123-160); their
  fixtures in `fixtures-nodes/` (`er-*`, `voi*`, `pb-*`, `rpb-*`, `mwm-*`, `lfj-*`, and the singles) are then checked by
  goldens only: `compare-nodes.mjs` has to skip a fixture without a live Python entry (small change) or list them in a
  `frozen-only` set. Check that `check-goldens.mjs` still covers them.
- `packages/harness/fixtures/canvas-nodes/`: delete `run_py_canvas_nodes.py` (207) and `regenerate.mjs` (103); keep
  `canvas-nodes.json` (the 116 cases captured from Python) as the frozen reference and say so in its README. Record the
  capture date in the file header.
- `adapter/tests/test_harness_service_mode.py` (567 lines): replace `_capture.build_state(case["init"])` by the serialized
  runs the file already builds (`serialized_runs`), delete the local halves of `test_a_flow_gives_the_same_state_in_both_modes`
  and `test_a_blocked_run_halts_the_flow_before_a_node_that_acts` (the service halves are asserted by
  `test_generated_harness_export_service.py`), then remove it from `ABSENT_NEEDS_HARNESS`.
- `adapter/tests/test_harness_service_process.py`: delete `test_the_fixture_is_what_the_python_helpers_give` (it imports
  `harness.process_tools`); the other four stay.
- Checks: `node scripts/harness-conformance/check-goldens.mjs`, the remaining `compare-*.mjs` jobs, `pytest
  adapter/tests/test_harness_service_mode.py`, `HARNESS_ABSENT=1` on it.

### K3. Local mode leaves the compiler, the adapter and the docs

- `packages/compiler/src`: delete `harness-nodes.ts` (312 lines: the local node code; `crewai.ts` line 1046 uses
  `harnessNodes.controlState` and moves to the service body) and `harness-wiring.ts` (210); remove the local preambles
  (`HARNESS_PREAMBLE` of `langgraph.ts` line 286, the equivalents in `crewai.ts` line 923 and `maf.ts` line 252) and the
  `serviceMode() ? ... : ...` branches (about 12 sites in the three files); `harness-service.ts`: `HarnessNodes` becomes
  `'service'` only (decision 2), `serviceMode()` and the module-level `mode` go. `compile.ts` line 20 keeps refusing
  Mastra.
- Tests and fixtures: delete `harness-nodes.test.ts` (33) and `fixtures/golden/harness-nodes.json` (295, the local code
  strings; its service twin `harness-nodes-service.json` stays), regenerate or delete the 27 local-mode goldens that contain
  `from harness.` (`fixtures/golden/langgraph/harness-*.py.golden` 13, `microsoft_agent_framework/` 13, `crewai/` 1; 9,882
  lines in all with the JSON) and add the service ones; `harness-service.test.ts` and `harness-integration.test.ts` lose
  their local cases. `adapter/tests/test_harness_compiled_nodes_on_runtime_state.py` (98 lines, 4 tests) goes whole (D3).
- `adapter/compiler.py` (218 lines): `harness_nodes_mode` and `harness_nodes_mode_for` reduce to "service, or a clear error
  when the service is not configured"; the `harness_nodes_fallback` log line, the `auto`/`local` values and the request
  field `harness_nodes` go (or accept only `service`).
- Tests: remove `local_only` marks (`test_generated_harness_export.py` already gone; `test_harness_compiled_nodes_...` gone)
  and the ledger rows D1, D3, D10's rollback sentence, and `apply_local_only`/the `local_only` marker in `conftest.py` and
  `service_mode.py` (`test_service_mode_ledger.py` loses two tests). The default adapter job then runs the old
  `service-mode-proof` suites with no variable; fold that job into it (it needs the node service built) and keep
  `harness-absent-proof` unchanged.
- Config and docs: `HARNESS_NODES_MODE` out of `docker-compose.yml` (lines 171-172), `.env.example` line 97,
  `docs/env-vars.md` line 41, `docs/deployment.md` lines 23-25 (the rollback paragraph), `docs/node-service-harness-api.md`
  line 228, `packages/compiler/README.md` line 115; turn `docs/service-mode-differences.md` into history.
- Checks: `npm test -w packages/compiler`, `npm run bundle -w packages/compiler`, the whole adapter suite in the default mode
  and with `HARNESS_ABSENT=1`, `docker compose config`, `scripts/check-env.sh`.

### K4. The 11 modules and their tests go

Only after K1-K3 are on the branch. One commit, so that no test is left importing a deleted module.

1. Delete the modules (3,253 lines): `adapter/harness/{runtime,checkpoint,execution,experience_learning,parallel_merge,
   process_tools,review_gate,risk,tool_reliability,voi,world_model_ops}.py`.
2. `adapter/harness/__init__.py` (687 lines): remove the nine `from .<module> import ...` blocks inside `TYPE_CHECKING`
   (lines 120-126 `execution`, 237 `parallel_merge`, 246 `process_tools`, 279-288 `review_gate`, 304 `risk`, 305-311
   `runtime`, 346-352 `tool_reliability`, 372 `voi`, 374 `world_model_ops`), the 44 entries of `_LAZY_EXPORTS` and their 44
   entries in `__all__`, and the phase-5 sentence of the docstring. About 130 lines. Verify with
   `python -c "import harness; [getattr(harness, n) for n in harness.__all__]"`.
3. `scripts/frozen-python.json`: remove the 11 rows (lines 20, 27, 29, 42, 48, 53, 55, 56, 65, 68, 70); the check fails both
   ways, so this is not optional.
4. Delete whole test files (982 lines; collected tests in brackets): `test_harness_runtime.py` (318, 21),
   `test_harness_checkpoint.py` (168, 8), `test_harness_constraint_revision.py` (92, 6), `test_harness_constraint_stall.py`
   (74, 4), `test_harness_retry_system_errors.py` (97, 6), `test_harness_failure_match_first_failure.py` (169, 7),
   `test_harness_ts_state_shapes.py` (64, 39). Each has a finished ledger row with replacements; set the rows to
   `done` with the `reason`/`replacement` they already name (`verified` notes are in the ledger since the preparation).
5. Trim these tests (the function bodies below are deleted with their now-unused imports; the files stay because the rest
   tests kept modules). 1,077 lines, 73 collected tests:

| file | module(s) | tests deleted | the tests |
|---|---|---|---|
| `test_harness_e2e.py` | parallel_merge | 1 of 8 | `test_e2e_05_parallel_branch_merge` |
| `test_harness_h.py` | execution | 2 of 11 | `test_execute_success_lifecycle_via_apply_task_outcome`, `test_execute_failure_lifecycle_via_apply_task_outcome` |
| `test_harness_lexical_default_off.py` | review_gate | 2 of 6 | `test_review_negation`, `test_review_phrases` |
| `test_harness_p1.py` | tool_reliability | 6 of 23 | `test_t04_evidence_store_roundtrip`, `test_t05_apply_envelope_caps_inference_from_grep`, `test_t06_apply_envelope_caps_any_evidence_type`, `test_t06b_apply_tool_reliability_refreshes_feasibility`, `test_t07_get_envelope_grep`, `test_t08_get_envelope_unknown_returns_none` |
| `test_harness_p2.py` | world_model_ops | 4 of 30 | `test_t01_observation_evidence_goes_to_observations_not_beliefs`, `test_t02_recompute_belief_health_fresh_world_model`, `test_t03_consistency_decreases_with_contradictions`, `test_update_world_model_folds_evidence_in_as_ts_does` |
| `test_harness_p4.py` | parallel_merge | 5 of 14 | `test_T07_merged_generation_id_is_max`, `test_T08_optimistic_contradiction_detected_at_merge`, `test_T09_reconcile_decays_domain_pair_probability`, `test_T09b_merge_semantics`, `test_T10_system_breaking_contradiction_at_merge_does_not_raise` |
| `test_harness_p5.py` | execution, review_gate, risk, voi | 35 of 48 | `test_T01_infrastructure_is_always_high_and_leaves_metadata_alone`, `test_T01_test_modules_are_always_low`, `test_T01_business_logic_composite_thresholds`, `test_T03_voi_is_uncertainty_reduction_times_decision_impact`, `test_T04_high_strength_means_no_need_to_gather`, `test_T05_low_tool_adequacy_triggers_gathering_and_reports_shortfall`, `test_T06_nothing_available_and_no_fallback_is_unresolvable_and_lowers_strength`, `test_T07_contradicts_high_reliability_belief_fails`, `test_T07_low_reliability_belief_no_failure`, `test_T07_paraphrased_negation_of_high_reliability_belief_fails`, `test_T07_unrelated_change_sharing_only_a_trigger_word_does_not_fail`, `test_T07_chinese_literal_negation_trigger_concatenation_fails`, `test_T07_chinese_paraphrase_of_high_reliability_belief_fails`, `test_T08_removes_required_field_fails_contract_check`, `test_T08_no_removal_passes_contract_check`, `test_T09_two_consecutive_failures_escalation`, `test_T09_success_resets_consecutive_count`, `test_apply_review_outcome_resets_on_pass`, `test_apply_review_outcome_increments_and_carries_failed_dimensions_on_fail`, `test_apply_review_outcome_is_the_same_bookkeeping_review_proposed_change_uses`, `test_T10_tool_error_creates_system_error_evidence`, `test_T10_tool_error_adds_to_observations_not_beliefs`, `test_T10c_system_error_evidence_prefixed_with_canonical_symptom`, `test_T10d_system_error_evidence_unprefixed_when_unrecognized`, `test_T11_successful_execution_records_change_log`, `test_T12_read_only_change_ephemeral_strategy`, `test_T13_reversibility_depends_on_change_type_only`, `test_T13_file_mutation_low_risk_patch_rollback`, `test_T14_successful_execution_leaves_task_status_to_the_driver`, `test_T14_task_transitions_to_failed_on_error`, `test_T22_dep_overlap_high_risk`, `test_T22_pruned_regions_detected`, `test_T23_low_risk_overlap_returns_list_not_exception`, `test_T24_no_overlap_empty_list`, `test_T24_none_memory_state_empty_list` |
| `test_harness_p6.py` | execution | 1 of 27 | `TestContextCompression::test_T15_action_dep_overlap_detects_pruned_regions` |
| `test_harness_process_concepts.py` | process_tools | 8 of 38 | `test_t29_list_processes_shape`, `test_t30_list_processes_sorted`, `test_t31_load_process_seeds_and_returns_first_step`, `test_t32_load_process_idempotent`, `test_t33_load_process_unknown_id_raises`, `test_t34_get_current_step_returns_none_when_complete`, `test_t35_complete_step_advances_to_next`, `test_t36_complete_step_unknown_id_raises` |
| `test_harness_q7_ask_question.py` | review_gate | 3 of 13 | `test_escalate_review_failure_ask_mode_off_is_a_plain_halt`, `test_escalate_review_failure_ask_mode_on_two_dimensions_builds_a_question`, `test_escalate_review_failure_single_dimension_or_not_triggered_falls_back` |
| `test_harness_ts_parity.py` | experience_learning | 3 of 19 | `test_journal_entry_and_failure_class_round_trip`, `test_recovery_attempts_pair_a_failure_with_the_strategy_tried_next`, `test_learn_from_journal_moves_weights_and_priors_by_the_learning_rate` |

   Also: `test_harness_ts_parity.py::test_state_json_round_trips_with_ts_shaped_fields` stays; replace its one
   `journal_entry_for(1, "DIRECT_EDIT", True)` by `JournalEntry(...)` built directly. `test_harness_e2e.py`: delete
   `test_e2e_05_parallel_branch_merge` (x4 frameworks) and the `parallel_merge` import.
6. `adapter/tests/service_mode.py`: `ABSENT_NEEDS_HARNESS` loses `test_harness_compiled_nodes_on_runtime_state.py`,
   `test_generated_harness_export.py` and `test_harness_service_mode.py` (K1, K2, K3 did it); `test_harness_e2e.py` stays
   in it (it still imports `harness.*` for kept modules).
7. Docs: `docs/service-mode-differences.md` (the "What retiring local mode would let..." section becomes "done");
   `docs/tests-and-scripts.md` rows for the trimmed files; `CONTRIBUTING.md` step 9 if it names `runtime`;
   `docs/architecture.md` if it names a deleted module (grep showed none in `docs/` besides the two lines above);
   `scripts/gen-stats.mjs` rewrites the counts (`node scripts/gen-stats.mjs`, then `--check`).
- Checks: `ruff check adapter/ && ruff format --check adapter/`, `cd adapter && mypy . --ignore-missing-imports
  --python-version 3.12`, `PYTHONPATH=adapter python3.12 -m pytest adapter/tests -q --co` (collection), the whole adapter
  suite, the same with `HARNESS_ABSENT=1` (the 47-file failure list of today shrinks by 17 files and the absent list by
  four), `node scripts/check-frozen-python.mjs`, `node scripts/check-test-ledger.mjs`, `node scripts/gen-stats.mjs
  --check`, `node scripts/harness-conformance/check-goldens.mjs`, the remaining conformance jobs, `npm test` of
  `packages/harness`, `packages/compiler`, `packages/node-service`.

## Lines removed

| commit | Python source | Python tests | scripts and fixtures | compiler (TS) |
|---|---|---|---|---|
| K1 | about 120 (`service_mode.py`) | 981 (old export file) | 0 | 0 |
| K2 | 35 (`run_py_nodes.py`) | about 50 (`test_harness_service_mode.py`, one test of `test_harness_service_process.py`) | 240 + 57 + 49 + 43 + 207 + 103 + about 12 | 0 |
| K3 | about 100 (`compiler.py`) | 98 + the `local_only` plumbing | 9,882 (golden files and JSON, regenerated service ones are added back) | 312 + 210 + about 300 (preambles and branches) + 33 |
| K4 | 3,253 modules + about 130 (`__init__.py`) + 11 rows of `frozen-python.json` | 982 whole files + 1,077 trimmed | 0 | 0 |

Totals (before adding the service goldens back): about 3,600 lines of Python source, 3,200 lines of Python tests (283 + 73
collected tests), about 10,600 lines of scripts and fixtures, about 850 lines of TypeScript. After the preparation batch
the test counts go up by 187 (new file) + 12 (TypeScript) and come down again by the same K1 deletion.

## Rollback and release order

- K1 and K2 change only tests and scripts: safe to merge on their own.
- K3 removes the rollback (`HARNESS_NODES_MODE=local`). Before it, release the compiler and the adapter in one step
  (the adapter image bundles the compiler: `npm run bundle -w packages/compiler`), because an old adapter with a new
  compiler (or the reverse) disagrees about `harness_nodes`.
- K4 is a pure deletion on top of K3 and reverts with `git revert`.

## Open (not part of this plan)

`test_harness_p0.py` (ledger `port/open`), `test_harness_state_schema.py` (no row), the 30 kept-module files of table 2 and
the 43 kept modules: they follow the private planner decision (`plans/python_drop_plan.md`, Q2).
