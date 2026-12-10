# Service mode: differences from local mode (history)

> **2026-12-10: local mode is retired** (owner decision of 2026-12-09, `docs/retire-local-mode-plan.md`, commits K1 to K4).
> The node service is the only home of the harness nodes. `HARNESS_NODES_MODE`, `auto`, the `harness_nodes: local`
> request value, the `local_only` test mark and the local node code are gone; this file is kept as the record of what
> differed and why each difference was accepted. Its rows and tables describe the state before the change.
> The 11 Python modules of "What retiring local mode would let the Python harness lose" (`runtime`, `checkpoint`,
> `execution`, `experience_learning`, `parallel_merge`, `process_tools`, `review_gate`, `risk`, `tool_reliability`, `voi`,
> `world_model_ops`) are deleted (commit K4): **done**.
> **Later the same day (batches D-C and D-F): the rest of the Python harness is deleted too** (all 43 other modules, 12,683
> lines, and their tests), with the private planner; only `langfuse_tracing.py` is left. The "still needs the package"
> lists below (`ABSENT_NEEDS_HARNESS`, D12) are empty now.

Proof 2 of the Python to TypeScript conversion (`plans/buildaharness_app_design_plan.md`, "Python to TypeScript: replacement
work"). Service mode is the compiler mode `harnessNodes: 'service'` (adapter: `harness_nodes: service` in a request, or
`HARNESS_NODES_MODE=service`): the harness canvas nodes of LangGraph, CrewAI and Microsoft Agent Framework flows are calls
to the node service, not code that runs on the in-process Python `harness` package. Since the default flip of
2026-12-09 the adapter's default is `HARNESS_NODES_MODE=auto`: service when `NODE_SERVICE_URL` and `NODE_SERVICE_SECRET`
are both set, else local with one warning; `local` and `service` (as a request value or in the variable) still win, and
`HARNESS_NODES_MODE=local` is the rollback. The TypeScript compiler's own default stays `local` (the adapter always sends
it an explicit mode). Local mode is unchanged.

## How the proof runs

`HARNESS_NODES_MODE=service pytest <the suites below>` (CI job `service-mode-proof`, with `REQUIRE_NODE_SERVICE=1`). With
the flip there are three ways to run a suite: `HARNESS_NODES_MODE=service` (this proof), `HARNESS_NODES_MODE=local` (the
rollback, kept as a CI job until the Python harness is deleted) and the default `auto` (no variable; no service
configured in the test process, so local; `test_harness_service_auto.py` starts a real service and checks `auto` end to
end).

- `adapter/compiler.py` reads the variable as its default, so every `compile_langgraph/crewai/maf` call of every test
  compiles in service mode. The suites' own assertions are the ones of local mode; they were not rewritten.
- `adapter/tests/service_mode.py` starts one REAL node service process (`packages/node-service/dist/service.mjs`, loopback,
  ephemeral port, a scripted model endpoint for belief inference) and puts its address and secret in the environment.
- The Python `harness` package is **un-importable for the generated code and the client** (`tests/exports/harness_blocker.py`:
  a hook on `__import__` that refuses `harness` and `harness.*` when the importer is code that was exec()'d without a module
  name, which is how every generated flow is loaded, or the client module). The tests' own modules and the adapter keep
  importing it: they build fixtures with it. Subprocess runs (`tests/exports/run_export.py`) install the same hook.
- Tests that seed or read the in-process harness state (`export.harness.world_model.add_contradiction(...)`,
  `export.harness.evidence_store.observations`) use `RunMirror`: a real `HarnessRunState` that is sent to the service before a
  run when the test changed it, and read back after it. The per-structure shapes are the TS schemas
  (`test_harness_ts_state_shapes.py`), so the round trip is exact. The generated code never sees the mirror.
- `@pytest.mark.local_only("Dn: ...")` skips a test in service mode; `Dn` must be a row below
  (`test_service_mode_ledger.py` checks both directions).

## The ledger

| id | difference | decision |
|---|---|---|
| D1 | `harness_state()`, `_harness_runs` and `_HARNESS_RUNS_KEPT` limit of the in-process run table do not exist; the service keeps its own runs (newest 1000, checkpointed runs never dropped). One test is skipped: `test_runs_that_nothing_can_resume_are_not_kept_for_ever`. | Accepted. The service's retention is proven in `packages/node-service` (run store tests). (no test: the file that carried the mark was deleted in K1) |
| D2 | Assertions on the **text** of generated code (`IG-CR/LG/MAF-02`: `_HarnessRunState`, `_harness_state` in the code). Service code has no in-process state. | Accepted (no test is skipped: in service mode the three tests assert the client import and the absence of `harness.runtime` instead). |
| D3 | `test_harness_compiled_nodes_on_runtime_state.py` execs the **local** node code text of `harness-nodes.json` on Python state. Service mode writes other code. Four tests are skipped. | Accepted. The counterpart is `test_harness_service_mode.py` (116 captured cases, each run against the service). |
| D4 | The service reads a flow-state `world_model_state` strictly (zod): a contradiction without `involved_beliefs` is refused (`422 node_failed`), where Python's `from_dict` fills defaults. `test_run_resume.py` wrote a short contradiction by hand; it now writes the full one (`Contradiction.to_dict()`), which both modes accept. | Accepted: strict is the safer side, and a flow state written by the nodes is always complete. (no test) |
| D5 | **Served since 2026-12-10** (was: not served). `list_processes`, `load_process`, `get_current_step`, `complete_step` of `harness/process_tools.py` and `harness_state` are served by the node service (`POST /v1/harness/process`, `GET /v1/harness/runs/<id>`; client functions of the same names in `buildaharness_harness_client.py`). A fn_ref or local tool_ref `harness.process_tools:<function>` compiles in service mode to the client module (`buildaharness_harness_client:<function>`), so the generated code imports no `harness` package; the spec given is not changed. The task graph is the run's (a `process_concept` node and the helpers share it). Compared with Python on one fixture file (`packages/node-service/fixtures/process-helpers.cases.json`, captured from `process_tools.py`; 9 cases: list, empty graph, load, load twice, unknown concept, unknown step, complete twice, drain every concept, two concepts in one graph): same results, same error types and `ValueError` text. What still differs: (a) `harness_state()` gives a **read-only JSON snapshot** (`{format, run_id, state: {...}}`), not the live `HarnessRunState`: a change to it is not sent back (D11). (b) A function called by a transform's `fn_ref` receives the flow state as its one argument; in local mode that made `get_current_step(dict)` fail, here a dict is read as the flow state (its `_harness_run`), so `get_current_step` and `list_processes` work as fn_refs and `load_process`/`complete_step` still fail (they need an id, not a state). (c) A MAF/CrewAI call outside a running flow makes a run instead of raising. (d) `harness_state` is no longer refused for a ref in the flow's own module (`mymod:harness_state` is that module's business; it never reached the generated name). **Still refused in explicit `service`, and `auto` keeps the flow local (log line `harness_nodes_fallback`)**: only a non-string `harness_meta.input_key` (the API's `input_key` is a string; the spec's schema asks for one). `harness.start` and the in-process loop are not canvas nodes. Limit: the decision is made on the flow of the run; a subflow (subgraph) compiles in its parent's mode. | Accepted (owner decision 2026-12-10 not needed: the twin matches Python on the fixtures; the two behaviour differences (a) and (b) are listed for the owner to confirm). Tested in `packages/node-service/src/harness-process.test.ts` (TypeScript and the endpoint on the fixture), `adapter/tests/test_harness_service_process.py` (Python on the fixture; the client on a real service; flows in LangGraph and MAF with the harness package un-importable), `packages/compiler/src/harness-service.test.ts` (the rewrite, the refusal that is left), `adapter/tests/test_harness_service_auto.py` (auto picks service for a process-helper flow, falls back for a non-string input key). (no test mark) |
| D6 | A Microsoft Agent Framework resume runs the flow again from the start. In-process that builds a fresh harness state each time, so the evidence before the pause appears once. In service mode the web adapter gives each attempt its own run (`<job>` then `<job>.r<n>`), which is the same. With `HARNESS_RUN_ID` set (one run for every attempt) the nodes before the pause run again on the same run and **add their evidence again** (`hello` three times, not two). LangGraph is unaffected (its run id is in the checkpointed flow state; a resume continues the run). | Accepted; the default is the equivalent one. Asserted in `test_harness_service_resume.py::test_maf_a_pinned_run_id_keeps_one_run_across_attempts` (not skipped). (no test) |
| D7 | Error text. A node that fails says `harness node <type>: the node service refused (422 node_failed) <Name: text>` where `Name` is the TypeScript error class (`ZodError`, ...), not the Python exception name. The halt is the client's own `EscalationHalt`/`SurfaceBlocker` (same fields and message, `Escalation halt: <reason>`) when the `harness` package is not importable, the harness package's own class when it is. Tests that catch it take the class from `_halts()`. | Accepted. (no test) |
| D8 | `experience_store_node` copies Python's `warm_start(...)` call, which raises when the store holds class priors or strategy weights. It does the same (`node_failed`); an empty store works; `experience_store: "shared"` is the service's file store. | Accepted, documented in `docs/node-service-harness-api.md`. (no test) |
| D9 | Belief inference (`update_world_model`, `integration_mode: infer_beliefs`) asks the **service's** model client, not the flow's `_make_llm`/`_invoke_with_trace`. **Settled (owner, 2026-12-09): the call stays visible in Langfuse.** Credentials: in compose the service's endpoint is the repo's LiteLLM (`http://litellm:4000`) with `LITELLM_MASTER_KEY`, the proxy and key the adapter's own model calls use (one key for the deployment; per-flow model credentials are not used). Langfuse: *verified in the repo's config* that LiteLLM forwards to Langfuse (`adapter/litellm_config.yaml`: `success_callback` and `failure_callback` are `["langfuse"]`; compose gives the litellm container `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY`, `LANGFUSE_HOST`), so every model call the service makes through the proxy is recorded as a generation. Nesting: the client sends the flow's Langfuse `trace_id` (and `parent_observation_id` when it has one) with the node request, and the service passes them as LiteLLM request metadata (`existing_trace_id`, `parent_observation_id`, `generation_name`), so the generation is **nested under the flow's trace when a trace id is available**, and otherwise a top-level generation named `harness:<node type>`. A trace id is available when the calling code has a live Langfuse context (the adapter's observed run functions) or the adapter gave one (`use_trace`); *not verified end to end*: that LiteLLM's installed version honours `existing_trace_id`/`parent_observation_id` (the image is `litellm:main-latest`, unpinned; the keys are those of LiteLLM's Langfuse integration documentation) and that LangGraph's worker threads inherit the context: a flow whose nodes run without a trace context gets the top-level generation. The service also logs one JSON line per node call (run id, node type, outcome, duration, model or `null`, trace id or `null`). Tests: the service sends the metadata to a fake model endpoint; the client sends the fields only when it has a trace. Without a model no beliefs are inferred (as Python when its call fails). | Settled. Remaining difference: the generation is a LiteLLM-recorded one, not one written by the flow's SDK. (no test) |
| D10 | Each harness node is one HTTP call (latency). A service that is down or refuses fails the run at that node; nothing falls back to local code, **also in `auto`** (when both `NODE_SERVICE_URL` and `NODE_SERVICE_SECRET` are set, the operator has said the service is there; running the nodes elsewhere silently would hide an outage and split a run's state between two places). Decided 2026-12-09: the error names the address and the rollback: "...the node service at NODE_SERVICE_URL=<url> cannot be reached or answered unreadably: ... Start it (docker compose up node-service), fix NODE_SERVICE_URL, or set HARNESS_NODES_MODE=local ...". What does degrade to local in `auto`: no URL or secret configured, and a flow the service cannot run (D5). | Accepted by design (`docs/node-service-harness-api.md`). Asserted in `test_harness_service_auto.py::test_a_service_that_is_configured_but_down_fails_the_run_and_says_so`. (no test mark) |
| D11 | `harness_state()` in service mode is a **read-only snapshot** of the run (JSON: `{format, run_id, state: {taskGraph, worldModel, ...}, tool_manifest, pending_reviewer_verdict, process_concept_id, experience_store}`; the keys are the service's serialized run), not the live object of local mode: attribute access (`harness_state().task_graph`) and in-place changes do not work. Code that changes the run does so through the harness nodes or the process helpers. | Needs the owner's confirmation (D5 (a)): a flow that mutates the in-process state from its own code cannot be served without a write endpoint for whole structures, which nothing in the repo uses. (no test mark) |
| D12 | **The harness-absent proof (2026-12-10).** CI job `harness-absent-proof` runs the generated-harness suites in the DEFAULT mode (`HARNESS_NODES_MODE` unset = `auto`, which picks service because the session's service is configured) with `HARNESS_ABSENT=1`: `sys.modules['harness'] = None` for the whole process (`tests/conftest.py`), so the adapter, the tests and the generated code all lose the package (service-mode-proof cuts it off for the generated code only). Result on 2026-12-10: 498 passed, 55 skipped, 0 failed over the 18 suites of the job plus the ledger test (every generated-code, integration, resume and process-helper suite except the four below); the two edits that were needed: `test_run_resume.py` builds its contradiction as a literal dict, `test_harness_service_process.py` imports the Python helpers only in the one test that compares with them (skipped when absent). **Still needs the package (left out, `ABSENT_NEEDS_HARNESS` in `tests/service_mode.py`, each with its reason; a test checks the list):** `test_generated_harness_export.py` (fixture library: it seeds and reads state with `Belief`, `Contradiction`, `Evidence`, `Task` and the 13 structures through `RunMirror`; the flows in it do run in service mode, proof 2; making it package-free means rewriting about 60 assertions to JSON accessors), `test_harness_compiled_nodes_on_runtime_state.py` (D3: tests the local code text on Python state), `test_harness_e2e.py` (tests the Python runtime and loop), `test_harness_service_mode.py` (proof 1 compares the service with the Python capture). Besides these, 48 more adapter test files test the Python harness itself and cannot be collected without it (list: `HARNESS_ABSENT=1 pytest --collect-only adapter/tests`). **Flows that need local mode** (the whole of it, any flow): none of the flows in the suites; `auto` keeps a flow local only for a non-string `harness_meta.input_key` (D5), and every flow runs local when no service is configured. Not covered by the proof: the private planner (`planner_api.py`, imports `loop`, `policy` and 15 more modules). | Accepted as a proof, not a deletion. The deletable set is in the section below. (no test mark) |
| D13 | **Experience store in Postgres (2026-12-10; optional, default stays the file store).** `NODE_SERVICE_EXPERIENCE_STORE=postgres` makes the service's shared store the tables of migrations 0011/0012 (`packages/node-service/src/experience-pg.ts`), shared with Python's `ExperienceStore`. Proven on a real Postgres 16 (tables from `alembic upgrade head`) by `packages/node-service/fixtures/experience-store.cases.json` (7 cases: empty store, candidate then promoted, promotion by type, by named weight keys, a new attempt un-promotes a row, the offline evaluation's three verdicts, newest-first reads up to a limit), whose `expect` values were produced by `adapter/harness/experience_store.py` through `scripts/harness-conformance/run_py_experience.py` (`--check` repeats that) and are met by the TypeScript store, table rows included; rows written by Python with its own payload shapes (`update_experience_store`) read by TypeScript, rows written by TypeScript read by Python, Python adding an attempt to a row TypeScript wrote; the harness endpoints on it (`experience_store_node`, `experience/refresh`, `experience/promote`). Differences (each a choice made, none hidden): (1) **Python's `append` never worked on a real database**: `:payload::jsonb` in `text()` is not a bind parameter, the INSERT failed and the bare `except` hid it, so `append()` stored nothing (found by this proof; fixed in `experience_store.py` as `CAST(:payload AS jsonb)`; no production caller builds a database-backed Python store, the tests use a fake session). Python's SQL also needs a sync driver (psycopg2) that `adapter/requirements.txt` does not carry. (2) The TypeScript interface is synchronous, so reads come from a cache of the promoted rows (loaded at start, reloaded by `refresh` and by promotion) and writes are queued in the background (`flush()` waits). A service started before another process promoted rows does not see them until `experience/refresh`. (3) Weights: Python's `upsert_strategy_weight` adds one attempt to cumulative counts and computes `rate`; the TypeScript setter writes `rate` as given (the harness's weights are moving averages or Wilson ratios, not counts) and takes the counts from the evidence set for the key in the same process, else leaves the stored counts. Python's offline evaluation therefore judges a TypeScript-written row by those counts (0 attempts: `insufficient_sample`) unless evidence was set. (4) The TypeScript harness has no per-task-class query: `getDecompositions()` returns the promoted entries of the type (newest `entryLimit`, default 100, oldest first), Python's `query_by_type` takes `task_class` and `limit` (default 10) and gives newest first; Python's `warm_start` seeds the best of the newest 3 decompositions, the TypeScript warm start seeds none (D8). (5) Types only TypeScript reads or writes: `CLASS_PRIOR` and `STRATEGY_EVIDENCE` (Python has no table for them and never queries these types); TypeScript-written entries carry payload keys (`decomposition`, `tool_id`, `workflow_steps`, `success_rate`, `strategy_sequence`) beside Python's (`tasks`, `workflow`, `strategy`, `switch_triggers`); Python-written entries are read with defaults (success rate 1, a workflow's dict steps by their `tool`/`name`, a decomposition by its tasks' descriptions, an empty `tool_id`). (6) A promoted `CLASS_PRIOR`/`STRATEGY_EVIDENCE` deletes the older promoted rows of its key. (7) `run_id` (a UUID, not null) is one fresh UUID per service process, since the TypeScript setters take no run id; `updateExperienceStore(runId, outcome)` stays in memory (no table for it), as in the file store. (8) `promote_strategy_weights([])` in Python promotes EVERY row (an empty list is falsy); the TypeScript `promoteStrategyWeights([])` promotes none. Python's `promote_entries` returns the count it was asked to promote, TypeScript the rows changed. Python's `query_by_type` leaves `promoted` at its default (false) on the entries it returns. (9) An unreachable database never throws into a run in either language; TypeScript logs it and counts failed writes (`writeFailures`). (10) Python's store has no forget or delete, so none was built. Not proven: concurrent writers (two services, or a service and a Python job, writing the same key: last write wins); the compose image with `pg` was not built here. | Needs the owner's confirmation of (3) and (4), the two places the stores' meanings differ; the rest is accepted. Tested in `packages/node-service/src/experience-pg.test.ts` (runs with `DATABASE_URL`; the Python half with `EXPERIENCE_PYTHON`) and CI job `node-service-experience-postgres`. (no test mark) |

`GET /run/{job}/harness-state` and `POST /run/{job}/escalation/respond` use the Python `state_store` (Postgres). Generated
code never wrote to it in either mode, so nothing changes; a service-mode run's state is read from the service
(MAF: `GET /v1/harness/runs/<job id>`, or `<job id>.r<n>` for a resume; LangGraph: the uuid its flow state keeps under `_harness_run`, in the job's result; CrewAI: not checked here).

## Results

Run on 2026-12-09 (Linux container, node 22, Python 3.12, frameworks as installed locally). `pass/skip` per mode; no
failures in either. "Mode-dependent" says whether the suite's flows have harness nodes or run the code a mode changes.

| suite | local | service | what the service run adds |
|---|---|---|---|
| `test_generated_harness_export` | 188/0 | 187/1 (D1) | **the core of the proof**: every harness node type, seeded and read state, verification, recovery, control state, BLOCKED stops actions (LangGraph, MAF, CrewAI, Mastra), clean state per run, resume sees its own run, concurrent runs do not share state |
| `test_harness_integration_LG/CR/MAF` | 16/0 each | 16/0 each | compile of all harness node types; the code-shape test asserts the client import (D2) |
| `test_harness_integration_MA` | 16/0 | 16/0 | Mastra: mode-independent (runs its harness in TypeScript) |
| `test_harness_compiled_nodes_on_runtime_state` | 4/0 | 0/4 (D3) | skipped: tests local code text |
| `test_run_resume` | 17/0 | 17/0 | LangGraph/CrewAI/MAF flows with a BLOCKED control state report a failed run (needs the service); pauses and resumes |
| `test_maf_pause_resume` | 10/0 | 10/0 | MAF pauses and resumes through the API, mode compiled in service mode |
| `test_harness_service_resume` (new) | 0/5 (service only) | 6/0 | LangGraph resume continues the same service run; run survives a **service restart** between pause and resume; MAF attempt runs `<job>`, `<job>.r1`, also after an adapter restart (flow compiled again in the same mode); pinned `HARNESS_RUN_ID`; request switch and bad value refused |
| `test_generated_code_parses` 153, `_conditions` 40, `_crewai` 36, `_crewai_debate` 7, `_crewai_loops` 10, `_crewai_subgraph` 12, `_langgraph` 73, `_mastra_loops` 29, `_mastra_maf` 43, `_mastra_state` 28, `test_harness_e2e` 32 | all pass | same counts, all pass | their flows have few or no harness nodes (`test_harness_e2e` runs the Python harness runtime, not generated code), so these show that the mode changes nothing else; CrewAI and MAF runs go through `run_export.py` subprocesses with the service address and the blocker |
| `test_service_mode_ledger` (new) | 7/0 | 7/0 | the switch (request, environment, Mastra, bad value), the client importable, ledger rows <-> marks |
| `test_harness_service_mode` (proof 1, existing) | 134/0 | not run in service mode (it starts its own services) | the 116 node cases and the flows, against a real service |

Total of the table in service mode: 754 passed, 5 skipped (1 D1, 4 D3), 0 failed, in the files above. Every skipped
case has a row in the ledger. No case needed a change to the node service or the compiler to pass: the contract gaps the
suites could have found (unserved functions, strict flow state, error text) are the rows D4, D5, D7, D8; none was cheap and
safe to remove (D4 would make the service accept less well-formed state, D5 and D8 follow Python's own behaviour).


## The default flip (2026-12-09) and what is left

The owner approved the flip, D9 and production hardening on 2026-12-09. Status of the checklist that this section used to
hold:

1. **D9**: settled above (LiteLLM credentials in compose; the call is a Langfuse generation through LiteLLM, nested in the flow's trace when a trace id is available; request log line). [done]
2. **Defaults flipped** [done]: the adapter's `HARNESS_NODES_MODE` has the value `auto`, and it is the default
   (`adapter/compiler.py: harness_nodes_mode`, per flow in `harness_nodes_mode_for`); the compiler library default stays
   `local`; `docker-compose.yml` has no profile on `node-service` and the adapter's `depends_on` for it is
   `required: false`; `scripts/setup-env.sh` writes `NODE_SERVICE_SECRET` and `NODE_SERVICE_URL`; `.env.example`,
   `docs/env-vars.md`, `docs/deployment.md` say so. Reworded from the old plan: `scripts/check-env.sh` does **not** require
   `NODE_SERVICE_SECRET`, because without it `auto` runs local, which is the supported degrade; and `required: false`
   instead of "required" for the same reason. `auto` is **per flow**: a flow the service cannot run (D5) stays local with a
   log line; a configured but unreachable service fails the run with a message that names `NODE_SERVICE_URL` and
   `HARNESS_NODES_MODE=local` (D10); nothing else falls back.
3. **The whole adapter suite with the flip**: run once with the default (`auto`, no service configured: local) at the end
   of the batch; results in the batch report. The CI `exports` job still needs a harness flow case in `spec/support.json`
   (not edited here: a row for the owner of that file is listed in the batch report). [partly open]
4. **Production service** [done, see the list in `docs/deployment.md` and `docs/node-service-harness-api.md`, "Operating
   it"]: volume and backup advice; `NODE_SERVICE_RUN_LIMIT`; request timeout; graceful shutdown; health reports store
   writability; single-replica rule stated; compose memory and cpu limits, restart policy, log rotation. Not done: secret
   rotation without restart; a replicated service (needs a shared queue); a metrics endpoint.
5. **Deletion batch D-A** (only after one green CI run on the flipped default, and the owner's go): `harness/runtime.py`,
   the modules it alone uses, the `__init__.py` re-exports and `build_harness_run_state` -- but note what still imports
   the Python harness: `run_api.py` (`harness.process_concept` registry check at `POST /run`, the harness-state and
   escalation endpoints through `harness.state_store`/`harness.escalation`), the conformance comparators and the tests
   that build state with it (`RunMirror` uses `HarnessRunState`, `build_harness_run_state`, and the structures'
   `from_dict`). Those uses must move first (the process-concept check to the service or the TypeScript registry; the
   mirror to reading the service's JSON). The frozen-python check loosens only by the files actually deleted. The
   `local` mode of `harness_nodes_mode`, the `local_only` marks and rows D1 and D3 go with the Python.
6. **Unserved functions** (D5) [done 2026-12-10]: the four process helpers and `harness_state` (a snapshot, D11) are served; `auto` chooses service
   for those flows. What `auto` still keeps local: a non-string `harness_meta.input_key` only. What still imports the Python harness at run time is
   listed in `plans/python_drop_plan.md` (adapter side: the `POST /run` concept-registry check, the harness-state and escalation endpoints, the
   test mirror) and the local mode itself; no generated service-mode code imports it.
7. **Keep the proof live after the flip**: keep one job running the harness suites with `HARNESS_NODES_MODE=local` until
   the Python code is deleted, then drop the `local_only` marks.

## What retiring local mode would let the Python harness lose (computed 2026-12-10)

`adapter/run_api.py` no longer imports `harness` (the `POST /run` concept check and the harness-state and escalation
endpoints use `harness_state_layer.py` and `adapter/harness_state_schema.json`, generated from TypeScript); no public
adapter file imports it. An import-graph walk (AST; roots: every adapter file, the private `planner*.py`, `loop`, `policy`)
keeps 43 of the 55 modules. The 12 that nothing kept imports, and what blocks deleting each **now**:

| module | imported by (harness) | other users |
|---|---|---|
| `runtime` | none | local-mode generated code (`from harness.runtime import ...` in `harness-nodes` output); `tests/service_mode.py` (`RunMirror`, `state_of`: `build_harness_run_state`); `scripts/harness-conformance/run_py_runtime.py`, `run_py_checkpoint.py`; `packages/harness/fixtures/canvas-nodes/run_py_canvas_nodes.py` (the capture proof 1 compares against); tests `test_harness_runtime`, `_checkpoint`, `_compiled_nodes_on_runtime_state`, `_constraint_revision`, `_constraint_stall`, `_failure_match_first_failure`, `_retry_system_errors`, `_ts_state_shapes` |
| `checkpoint` | `runtime` | `test_harness_checkpoint` |
| `execution` | `runtime` | `test_harness_h`, `_p5`, `_p6` |
| `experience_learning` | `runtime` | `test_harness_ts_parity` |
| `parallel_merge` | `runtime` | `test_harness_e2e`, `_p4` |
| `review_gate` | `runtime` | `test_harness_lexical_default_off`, `_p5`, `_q7_ask_question` |
| `risk` | `runtime` | `test_harness_p5` |
| `tool_reliability` | `runtime` | `test_harness_p1` |
| `voi` | `runtime` | `test_harness_p5` |
| `world_model_ops` | `runtime` | `test_harness_p2` |
| `process_tools` | none | local-mode `fn_ref harness.process_tools:*` (D5, compiled to the client in service mode); `test_harness_process_concepts`, the D5 fixture's capture in `test_harness_service_process` |
| `langfuse_tracing` | none | nothing (unused even with local mode) |

So the nine modules below `runtime` go with it (their only importer is `runtime`); each also has the unit tests named. The
rest of the 43 are kept by the private planner and `loop`/`policy`, not by the public adapter. Nothing was deleted
(owner decision); the freeze check is unchanged.

## Retiring local mode: test disposition (2026-12-10)

Preparation only: nothing is deleted and no default changed (owner decision pending; the plan to execute is
`docs/retire-local-mode-plan.md`). Every test that exercises Python-only harness behaviour was classified one by one, and
each verdict was checked: a `covered-by` names a TypeScript (or node-service) test whose title exists in the named file
(checked by script for every row) and whose assertions were read against the Python test; where the TypeScript twin
differs in shape, the note says so.

Scope. `HARNESS_ABSENT=1 pytest --collect-only adapter/tests` fails to collect 47 files at this commit (D12 counted 48 when
it was written), besides the four of `ABSENT_NEEDS_HARNESS` that are skipped by name. The 47 are of two kinds:

1. **17 files that import one of the 11 modules to delete** (`runtime`, `checkpoint`, `execution`, `experience_learning`,
   `parallel_merge`, `process_tools`, `review_gate`, `risk`, `tool_reliability`, `voi`, `world_model_ops`), and the four
   files of `ABSENT_NEEDS_HARNESS` (all four touch the modules: `test_harness_service_mode` through the capture script `run_py_canvas_nodes.py`). Table 1 gives a verdict for each of their tests that touches a module (a parametrized test is
   one row).
2. **30 files that test the other, kept modules** (the private planner and `loop`/`policy` keep 43 of the 55 modules).
   They do not need a verdict for the deletion; Table 2 lists them with their ledger row, so nothing is lost when their
   modules go later.

Verdicts: 113 `covered-by`, 4 `new-test` (written in this batch), 19 `retire`
(136 rows).

**New tests written now** (all pass; none needed a change to production code):

- `packages/harness/src/nodes/world-model-contradiction.test.ts`: "consistency is 1 - contradictions/beliefs: 3
  contradictions on 6 beliefs give 0.5" (the exact case of `test_harness_p2.py::test_t03`).
- `packages/harness/src/canvas-nodes/canvas-nodes.test.ts`: "apply_tool_reliability: the ready-made envelopes" (6 rows:
  every source of the Python `TOOL_RELIABILITY_ENVELOPES` table and an unknown tool, values captured from Python; the
  fixture had only `grep`). This is a differential: Python is the reference.
- `adapter/tests/test_generated_harness_export_service.py`: the rewrite of `test_generated_harness_export.py` (part 2 below).

**Retire, and why that is acceptable.** Every `retire` row is a behaviour that exists only in the Python runtime or its
helpers and that nothing outside the tests calls: the `on_node` tracing hook and the `plan_template` export of
`runtime.py`; `execution.action_dep_overlap` (a list-returning helper; the boolean twin `MemoryState.action_dep_overlap`
is covered in `state/state.test.ts`); the synchronous wrapper rule "run() refuses to hide a pause"; the three
`test_harness_ts_state_shapes` tests (they check the Python producer against the TypeScript schemas); the four
`compiled_nodes_on_runtime_state` tests (D3: the local code text); the process-helper fixture check (the fixture becomes
the frozen reference); two `test_harness_service_mode` tests that compare local with service. None is a user-visible
behaviour of a service-mode flow.

### Table 1: tests that exercise the 11 modules

| test (file::test) | what it checks | verdict | covered by / why |
|---|---|---|---|
| `test_harness_checkpoint.py::test_checkpoints_are_yielded_at_each_suspend_point_and_at_the_end` | a checkpoint at the proposal suspend point, after iterations and at the end | covered-by | `harness-runtime-checkpoint-wire.test.ts`: "are taken at the proposal suspend point, after iterations, and once at the end" |
| `test_harness_checkpoint.py::test_checkpoint_has_the_ts_wire_shape` | checkpoint carries schema version, config, progress and all state structures (zod-valid) | covered-by | `harness-runtime-checkpoint-wire.test.ts`: "carry the schema version, run config, progress and every state structure" |
| `test_harness_checkpoint.py::test_pause_then_resume_matches_an_uninterrupted_run` | pause (two kinds) then resume reaches the same end as one run | covered-by | `harness-runtime-checkpoint.test.ts`: "resume() continues from a checkpoint and reaches the same completion a single run would" |
| `test_harness_checkpoint.py::test_pause_on_a_continuation_then_resume_finishes_the_task` | a continuation pause resumes without repeating executed steps | covered-by | `harness-runtime-checkpoint-wire.test.ts`: "resuming a paused continuation does not repeat the steps already executed"; `harness-runtime-suspend.test.ts`: "resumes a paused continuation across a simulated process restart" |
| `test_harness_checkpoint.py::test_run_refuses_to_hide_a_pause` | the synchronous Python run() raises RuntimeError when should_pause fires | retire | Python wrapper API detail: TypeScript run() returns a typed `paused` outcome (asserted in harness-runtime-checkpoint.test.ts, status "paused"); nothing in service mode calls the Python run(). |
| `test_harness_checkpoint.py::test_v1_checkpoint_is_migrated_and_a_newer_one_is_rejected` | v1 checkpoint migrated; newer version rejected | covered-by | `harness-checkpoint.test.ts`: "throws CheckpointSchemaError for a version newer than this build understands"; `harness-runtime-suspend.test.ts`: "a v1 checkpoint round-trips through HarnessRuntime.resume() via the registered migration" |
| `test_harness_checkpoint.py::test_store_round_trip_and_unreadable_checkpoints_are_discarded` | store round trip; an unreadable checkpoint is discarded and deleted | covered-by | `harness-checkpoint.test.ts`: "round-trips a checkpoint unchanged"; `harness-checkpoint.test.ts`: "discards (does not throw) an unmigratable checkpoint and deletes it from the store" |
| `test_harness_runtime.py::test_init_builds_a_task_per_criterion_and_resolves_control_state` | one task per criterion; control state resolved at generation 1 | covered-by | `harness-runtime-node-order.test.ts`: "builds one task per success criterion, resolves control state at generation 1" |
| `test_harness_runtime.py::test_init_reports_dangling_dependency` | invalid task graph at init reports the dangling dependency | covered-by | `nodes/nodes-p11.test.ts`: "validate_task_graph() called at init; invalid graph returns valid=false with errors" |
| `test_harness_runtime.py::test_self_referential_recovery_dependency_is_rejected` | self-referential recovery dependency throws at init | covered-by | `nodes/nodes-p11.test.ts`: "self-referential dep throws at init" |
| `test_harness_runtime.py::test_single_task_run_follows_the_ts_node_order` | fixed node order for one task, ends with output_validation | covered-by | `harness-runtime-node-order.test.ts`: "a single-task run visits the nodes in the fixed order" |
| `test_harness_runtime.py::test_reviewer_pass_runs_unless_skipped` | reviewer_pass runs unless skipReviewerPass | covered-by | `harness-runtime-skip-reviewer-pass.test.ts`: "true: reviewer_pass/reviewer_pass_2 never run" |
| `test_harness_runtime.py::test_failing_task_goes_through_rollback_replan` | failed task: rollback_replan, stays FAILED, could-not-complete reply | covered-by | `harness-runtime-node-order.test.ts`: "a failing task goes through rollback_replan, stays FAILED" |
| `test_harness_runtime.py::test_continuable_execution_reruns_the_task_without_sub_step_a` | continuing execution re-runs without selecting again | covered-by | `harness-runtime-node-order.test.ts`: "a continuing execution re-runs the task without selecting it again" |
| `test_harness_runtime.py::test_budget_exhaustion_raises_escalation_halt` | steps_used == max_steps halts with budget_exhausted | covered-by | `nodes/nodes-p11.test.ts`: "steps_used == max_steps" |
| `test_harness_runtime.py::test_budget_backstop_does_not_fire_when_all_tasks_complete` | a budget that exactly covers the tasks completes | covered-by | `harness-runtime-budget-answer.test.ts`: "a budget that exactly covers the tasks completes instead of halting" |
| `test_harness_runtime.py::test_semantic_task_completion_rejection_fails_the_task` | a not-done verdict fails the task | covered-by | `harness-runtime-task-completion.test.ts`: "not done: the task fails like a thrown executor" |
| `test_harness_runtime.py::test_caller_update_restarts_the_iteration` | caller update restarts the iteration | covered-by | `harness-runtime-node-order.test.ts`: "a caller update restarts the iteration before any task work" |
| `test_harness_runtime.py::test_on_node_hook_sees_every_node_and_cannot_break_the_run` | Python-only `on_node` tracing hook sees every node and its raise is swallowed | retire | TypeScript HarnessRunOptions has no onNode (only the Python runtime has it; run_api.py uses an unrelated on_node_* of its own). The "a throwing host hook never breaks the run" half is asserted for the TS hooks in harness-runtime-host-callback-faults.test.ts. |
| `test_harness_runtime.py::test_exhausted_recovery_budget_halts_a_stalled_run` | a spent recovery budget halts at a stall | covered-by | `harness-runtime-recovery-budget.test.ts`: "a spent budget halts at a stall instead of replanning" |
| `test_harness_runtime.py::test_plan_export_runs_each_iteration_and_never_raises` | Python-only plan_template export through harness.plan_store each iteration | retire | No TypeScript twin and no caller: only runtime.py reads `plan_template`; the private planner uses loop.py/plan_store directly. Goes with runtime.py; plan_store itself stays (loop.py). |
| `test_harness_runtime.py::test_db_shaped_experience_store_is_warm_started_and_captures_completions` | a DB-shaped store (no get_strategy_weights) is warm-started and credited per completion | covered-by | `nodes/nodes-p11.test.ts`: "ExperienceStore.update() called after each task reaches COMPLETE status"; `nodes/nodes-p11.test.ts`: "warm_start no-ops gracefully when experienceStore returns empty collections" (the duck-typing of a DB API shape is Python-only and goes with runtime.py) |
| `test_harness_runtime.py::test_adapter_run_state_is_seeded_like_ts_initialize` | the adapter-built run state is seeded like TS initialize | covered-by | `harness-runtime-node-order.test.ts`: "seeds the curated failure-mode library and the journal retention policy"; `nodes/nodes-p11.test.ts`: "all 13 state objects created with correct default values" |
| `test_harness_runtime.py::test_semantic_hypotheses_are_generated_once_and_judged` | semantic hypotheses asked once; judge eliminates | covered-by | `harness-runtime-semantic-hypotheses.test.ts`: "is asked exactly once even across several iterations"; `harness-runtime-semantic-hypotheses.test.ts`: "the judge sees the semantic hypotheses and only the new observations" |
| `test_harness_runtime.py::test_semantic_hypothesis_hooks_fail_open` | hooks fail open | covered-by | `harness-runtime-semantic-hypotheses.test.ts`: "fails open: an empty list, a throw and blank explanations"; `harness-runtime-semantic-hypotheses.test.ts`: "fails open: a judge that throws" |
| `test_harness_runtime.py::test_reviewer_revision_reopens_the_last_completed_task_once` | reviewer revision reopens the last task once | covered-by | `harness-runtime-reviewer-revision.test.ts`: "a note from the host reopens the last completed task"; `harness-runtime-reviewer-revision.test.ts`: "runs the reopened task exactly once more" |
| `test_harness_runtime.py::test_supervisor_resolution_fails_open_and_coerces` | a raising decider fails open to CONTINUE; a good directive is coerced and reported once | covered-by | `supervisor.test.ts`: "a rejecting decider fails open to CONTINUE"; `supervisor.test.ts`: "returns the coerced directive and reports it once" |
| `test_harness_runtime.py::test_resolve_gather_evidence_paths` | GATHER_EVIDENCE: not wired, done with observations, failed | covered-by | `investigation.test.ts`: "degrades to CONTINUE (labelled) when no host callback is supplied"; `investigation.test.ts`: "runs the host, merges findings, bumps generation, returns CONTINUE"; `investigation.test.ts`: "a throwing host degrades to CONTINUE without merging" |
| `test_harness_constraint_revision.py::test_a_violation_reopens_the_task_once_and_the_second_answer_is_the_result` | a violation reopens the task once and the second answer is the result | covered-by | `harness-runtime-constraint-revision.test.ts`: "a violation reopens the task once" (imports harness.runtime (HarnessRuntime/HarnessRunOptions) as the driver) |
| `test_harness_constraint_revision.py::test_negative_control_no_handler_the_same_violation_fails_the_run` | negative control no handler the same violation fails the run | covered-by | `harness-runtime-constraint-revision.test.ts`: "negative control — no handler" (imports harness.runtime (HarnessRuntime/HarnessRunOptions) as the driver) |
| `test_harness_constraint_revision.py::test_a_second_violation_returns_the_answer_with_the_violation_attached_and_one_revision_is_attempted` | a second violation returns the answer with the violation attached and one revision is attempted | covered-by | `harness-runtime-constraint-revision.test.ts`: "a second violation returns the answer with the violation attached" (imports harness.runtime (HarnessRuntime/HarnessRunOptions) as the driver) |
| `test_harness_constraint_revision.py::test_a_clean_answer_has_no_unresolved_violations` | a clean answer has no unresolved violations | covered-by | `harness-runtime-constraint-revision.test.ts`: "a clean answer carries no unresolved violations" (imports harness.runtime (HarnessRuntime/HarnessRunOptions) as the driver) |
| `test_harness_constraint_revision.py::test_a_clean_first_answer_never_fires_the_handler` | a clean first answer never fires the handler | covered-by | `harness-runtime-constraint-revision.test.ts`: "a clean first answer never fires the handler" (imports harness.runtime (HarnessRuntime/HarnessRunOptions) as the driver) |
| `test_harness_constraint_revision.py::test_a_throwing_handler_never_breaks_the_run` | a throwing handler never breaks the run | covered-by | `harness-runtime-constraint-revision.test.ts`: "a throwing handler never breaks the run" (imports harness.runtime (HarnessRuntime/HarnessRunOptions) as the driver) |
| `test_harness_constraint_stall.py::test_stalled_run_returns_its_reply_and_the_judge_never_sees_it` | stalled run returns its reply and the judge never sees it | covered-by | `harness-runtime-constraint-stall.test.ts`: "a stalled run returns its could-not-complete reply" (imports harness.runtime (HarnessRuntime/HarnessRunOptions) as the driver) |
| `test_harness_constraint_stall.py::test_negative_control_a_real_answer_is_still_judged` | negative control a real answer is still judged | covered-by | `harness-runtime-constraint-stall.test.ts`: "negative control — a real answer is still judged" (imports harness.runtime (HarnessRuntime/HarnessRunOptions) as the driver) |
| `test_harness_constraint_stall.py::test_lexical_match_opt_in_does_not_fire_on_the_stalled_reply` | lexical match opt in does not fire on the stalled reply | covered-by | `harness-runtime-constraint-stall.test.ts`: "the lexical caller-constraint match (opt-in, no judge)" (imports harness.runtime (HarnessRuntime/HarnessRunOptions) as the driver) |
| `test_harness_constraint_stall.py::test_lexical_match_negative_control_still_fails_a_real_answer` | lexical match negative control still fails a real answer | covered-by | `harness-runtime-constraint-stall.test.ts`: "the lexical caller-constraint match (opt-in, no judge)" (imports harness.runtime (HarnessRuntime/HarnessRunOptions) as the driver) |
| `test_harness_retry_system_errors.py::test_a_thrown_error_is_retried_once_and_the_turn_succeeds` | a thrown error is retried once and the turn succeeds | covered-by | `harness-runtime-retry-system-errors.test.ts`: "a thrown error (no failure-mode match" (imports harness.runtime (HarnessRuntime/HarnessRunOptions) as the driver) |
| `test_harness_retry_system_errors.py::test_a_failure_without_a_kind_counts_as_a_system_error` | a failure without a kind counts as a system error | covered-by | `harness-runtime-retry-system-errors.test.ts`: "a failure reported without a kind counts as a system error" (imports harness.runtime (HarnessRuntime/HarnessRunOptions) as the driver) |
| `test_harness_retry_system_errors.py::test_negative_control_an_exhausted_budget_is_not_retried` | negative control an exhausted budget is not retried | covered-by | `harness-runtime-retry-system-errors.test.ts`: "an exhausted iteration budget is NOT retried" (imports harness.runtime (HarnessRuntime/HarnessRunOptions) as the driver) |
| `test_harness_retry_system_errors.py::test_negative_control_option_off_a_thrown_error_is_not_retried` | negative control option off a thrown error is not retried | covered-by | `harness-runtime-retry-system-errors.test.ts`: "the option off: a thrown error is not retried either" (imports harness.runtime (HarnessRuntime/HarnessRunOptions) as the driver) |
| `test_harness_retry_system_errors.py::test_retry_failed_task_still_retries_everything` | retry failed task still retries everything | covered-by | `harness-runtime-retry-system-errors.test.ts`: "retryFailedTask still retries everything" (imports harness.runtime (HarnessRuntime/HarnessRunOptions) as the driver) |
| `test_harness_retry_system_errors.py::test_a_persistent_system_error_is_retried_exactly_once_then_gives_up_gracefully` | a persistent system error is retried exactly once then gives up gracefully | covered-by | `harness-runtime-retry-system-errors.test.ts`: "a persistent system error is retried exactly once" (imports harness.runtime (HarnessRuntime/HarnessRunOptions) as the driver) |
| `test_harness_failure_match_first_failure.py::test_a_recovered_decomposed_turn_asks_the_matcher_once_not_once_per_remaining_task` | a recovered decomposed turn asks the matcher once not once per remaining task | covered-by | `harness-runtime-failure-match-first-failure.test.ts`: "a recovered decomposed turn asks once" (imports harness.runtime (HarnessRuntime/HarnessRunOptions) as the driver) |
| `test_harness_h.py::test_execute_success_lifecycle_via_apply_task_outcome` | execute() success leaves the task PENDING (the driver applies the outcome) | covered-by | `nodes/execute-task-status.test.ts`: "leaves a successful task as it was and marks a thrown one FAILED" |
| `test_harness_h.py::test_execute_failure_lifecycle_via_apply_task_outcome` | execute() failure marks the task FAILED | covered-by | `nodes/execute-task-status.test.ts`: "leaves a successful task as it was and marks a thrown one FAILED" |
| `test_harness_lexical_default_off.py::test_review_negation` | review-negation off: a phrase-level conflict passes; on: it fails | covered-by | `lexical/lexical-off.test.ts`: "review-negation: a phrase-level conflict with a high-confidence belief passes"; `lexical/lexical-off.test.ts`: "enabled: the exact library match and the review negation work as before" (off arm and on arm in the same file) |
| `test_harness_lexical_default_off.py::test_review_phrases` | review-phrases off passes a "syntax error" description; on fails code quality | covered-by | `lexical/lexical-off-switched-on.test.ts`: "review-phrases: a "syntax error" description fails code quality only when on" |
| `test_harness_p1.py::test_t04_evidence_store_roundtrip` | EvidenceStore to_dict/from_dict keeps observations, envelopes, manifest | covered-by | `nodes/evidence-and-hypotheses.test.ts`: "keeps observations, reliability envelopes and the tool availability manifest" |
| `test_harness_p1.py::test_t05_apply_envelope_caps_inference_from_grep` | HIGH INFERENCE from grep capped to LOW | covered-by | `nodes/evidence-and-hypotheses.test.ts`: "caps an INFERENCE as well as an OBSERVATION" |
| `test_harness_p1.py::test_t06_apply_envelope_caps_any_evidence_type` | the cap applies to OBSERVATION too | covered-by | `nodes/nodes-p8.test.ts`: "LOW envelope caps HIGH observation reliability to LOW conclusion reliability" |
| `test_harness_p1.py::test_t06b_apply_tool_reliability_refreshes_feasibility` | feasibility follows the LOW-envelope ratio | covered-by | `nodes/nodes-p8.test.ts`: "updates verification_health.feasibility from tool_envelope_gap count" |
| `test_harness_p1.py::test_t07_get_envelope_grep` | get_envelope("grep") returns the ready-made LOW envelope | new-test | `canvas-nodes/canvas-nodes.test.ts`: "a HIGH observation from %s ends at %s" (WRITTEN NOW: the fixture had only grep; the new test runs the node on a HIGH observation of every source of Python TOOL_RELIABILITY_ENVELOPES (values captured from Python) and the apply_tool_reliability cases already compare with the Python capture. The Python table is used only by local-mode generated code (harness-nodes.ts); apply_tool_reliability_envelope has no caller) |
| `test_harness_p1.py::test_t08_get_envelope_unknown_returns_none` | get_envelope of an unknown tool is None (no cap) | new-test | `canvas-nodes/canvas-nodes.test.ts`: "a HIGH observation from %s ends at %s" (same test, the row completely_unknown_custom_tool stays HIGH) |
| `test_harness_p2.py::test_t01_observation_evidence_goes_to_observations_not_beliefs` | OBSERVATION evidence integrated into observations only | covered-by | `nodes/nodes-p8.test.ts`: "observation added to observations[] only" (Python goes through integrate_evidence() (Python-only helper); the TS entry point is updateWorldModel, same rule) |
| `test_harness_p2.py::test_t02_recompute_belief_health_fresh_world_model` | fresh world model has full health | covered-by | `nodes/world-model-contradiction.test.ts`: "belief health of an empty world model is full health" |
| `test_harness_p2.py::test_t03_consistency_decreases_with_contradictions` | 3 contradictions on 6 beliefs gives consistency 0.5 | new-test | `nodes/world-model-contradiction.test.ts`: "consistency is 1 - contradictions/beliefs: 3 contradictions on 6 beliefs give 0.5" (WRITTEN NOW: nodes-p8.test.ts asserts the same formula on 1 of 2 (0.5); this adds the exact Python case and a 0-contradiction case) |
| `test_harness_p2.py::test_update_world_model_folds_evidence_in_as_ts_does` | observation/inference folding, generation bump, support health | covered-by | `nodes/world-model-contradiction.test.ts`: "records an observation and its pruned region, then an inference as a belief" (same assertions line for line) |
| `test_harness_p4.py::test_T07_merged_generation_id_is_max` | merged generation id is the max of the branches | covered-by | `nodes/nodes-p9.test.ts`: "parallel branch merge takes max(generation_id) across joining branches" |
| `test_harness_p4.py::test_T08_optimistic_contradiction_detected_at_merge` | a contradiction only the merge shows is detected | covered-by | `nodes/nodes-p9.test.ts`: "parallel branch merge runs contradiction detection on merged world model" |
| `test_harness_p4.py::test_T09_reconcile_decays_domain_pair_probability` | conflict probability x0.9, merged generation stamped | covered-by | `nodes/planning-task-graph.test.ts`: "lowers the probability of a pair that merged cleanly by a tenth" |
| `test_harness_p4.py::test_T09b_merge_semantics` | union by id, later wins, assumptions deduplicated, change log dropped | covered-by | `nodes/planning-task-graph.test.ts`: "unions by id with the later branch winning, deduplicates assumptions" |
| `test_harness_p4.py::test_T10_system_breaking_contradiction_at_merge_does_not_raise` | SYSTEM_BREAKING at merge does not raise; control state BLOCKED | covered-by | `nodes/planning-task-graph.test.ts`: "a system-breaking contradiction held by a branch denies the merged state without raising" |
| `test_harness_e2e.py::test_e2e_01_happy_path` | a healthy run completes without escalating | covered-by | `harness-runtime-scenarios.test.ts`: "a healthy single task runs once and completes without escalating" |
| `test_harness_e2e.py::test_e2e_02_blocked_escalation` | worst-case dimensions: control state blocks | covered-by | `harness-runtime-scenarios.test.ts`: "with every dimension at its worst, the control state denies and blocks every dimension" |
| `test_harness_e2e.py::test_e2e_03_recovery_cycle` | switch_strategy walks the ladder | covered-by | `nodes/recovery-memory.test.ts`: "successive failures walk DIRECT_EDIT to ESCALATE and stay there" |
| `test_harness_e2e.py::test_e2e_04_warm_start_noop_when_no_store` | warm_start with no store loads nothing | covered-by | `nodes/warm-start.test.ts`: "an unavailable store changes no strategy state" |
| `test_harness_e2e.py::test_e2e_05_parallel_branch_merge` | two branches merge, contradictions detected | covered-by | `harness-runtime-scenarios.test.ts`: "merging two branches keeps the observations and beliefs of both" |
| `test_harness_e2e.py::test_e2e_06_context_compression` | compression from 90% of the token budget | covered-by | `nodes/recovery-memory.test.ts`: "runs from 90% of the token budget" |
| `test_harness_e2e.py::test_e2e_07_reviewer_reentry` | reopened task ids re-enter the main loop | covered-by | `nodes/nodes-p11.test.ts`: "non-empty reopened_task_ids causes HarnessRuntime to re-enter main loop" |
| `test_harness_e2e.py::test_e2e_08_max_steps_budget` | max_steps escalates budget_exhausted | covered-by | `nodes/nodes-p11.test.ts`: "steps_used == max_steps" |
| `test_harness_p5.py::test_T01_infrastructure_is_always_high_and_leaves_metadata_alone` | infrastructure is HIGH, metadata untouched | covered-by | `nodes/nodes-p9.test.ts`: "an infrastructure action is HIGH and leaves its metadata untouched" |
| `test_harness_p5.py::test_T01_test_modules_are_always_low` | test modules LOW however large | covered-by | `nodes/execution-verification.test.ts`: "a test module stays LOW however large the change" |
| `test_harness_p5.py::test_T01_business_logic_composite_thresholds` | composite score thresholds | covered-by | `nodes/execution-verification.test.ts`: "scores business logic from change size and file centrality: LOW, MEDIUM, HIGH" |
| `test_harness_p5.py::test_T03_voi_is_uncertainty_reduction_times_decision_impact` | VOI formula | covered-by | `nodes/execution-verification.test.ts`: "is uncertainty reduction times decision impact, and 0 with a single hypothesis" |
| `test_harness_p5.py::test_T04_high_strength_means_no_need_to_gather` | strong verification: no gathering | covered-by | `nodes/execution-verification.test.ts`: "asks for nothing when verification is strong and every tool is there" |
| `test_harness_p5.py::test_T05_low_tool_adequacy_triggers_gathering_and_reports_shortfall` | low adequacy gathers | covered-by | `nodes/execution-verification.test.ts`: "gathers and reports the shortfall when few tools are available" |
| `test_harness_p5.py::test_T06_nothing_available_and_no_fallback_is_unresolvable_and_lowers_strength` | nothing available lowers strength | covered-by | `nodes/execution-verification.test.ts`: "with nothing available and no fallback, lowers verification strength to the adequacy" |
| `test_harness_p5.py::test_T07_contradicts_high_reliability_belief_fails` | negating a HIGH belief fails consistency | covered-by | `nodes/nodes-p10.test.ts`: "world-model consistency check rejects change contradicting any HIGH-reliability belief" |
| `test_harness_p5.py::test_T07_low_reliability_belief_no_failure` | negating a LOW belief passes | covered-by | `nodes/execution-verification.test.ts`: "does not block a change that negates a low-confidence belief" |
| `test_harness_p5.py::test_T07_paraphrased_negation_of_high_reliability_belief_fails` | paraphrased negation fails | covered-by | `nodes/nodes-p10.test.ts`: "world-model consistency check catches a paraphrased negation, not just a literal one" |
| `test_harness_p5.py::test_T07_unrelated_change_sharing_only_a_trigger_word_does_not_fail` | shared trigger word only: passes | covered-by | `nodes/nodes-p10.test.ts`: "does not flag a change merely sharing a trigger word with an unrelated belief" |
| `test_harness_p5.py::test_T07_chinese_literal_negation_trigger_concatenation_fails` | Chinese literal negation | covered-by | `nodes/nodes-p10.test.ts`: "catches a literal Chinese negation trigger" |
| `test_harness_p5.py::test_T07_chinese_paraphrase_of_high_reliability_belief_fails` | Chinese paraphrase | covered-by | `nodes/nodes-p10.test.ts`: "catches a paraphrased Chinese negation" |
| `test_harness_p5.py::test_T08_removes_required_field_fails_contract_check` | removing a required section fails the contract check | covered-by | `nodes/nodes-p10.test.ts`: "output contract pre-check catches missing required interface field before mutation" |
| `test_harness_p5.py::test_T08_no_removal_passes_contract_check` | no removal passes | covered-by | `nodes/execution-verification.test.ts`: "passes a change that removes no required section" |
| `test_harness_p5.py::test_T09_two_consecutive_failures_escalation` | second consecutive failure escalates | covered-by | `nodes/nodes-p10.test.ts`: "second consecutive failure on same task triggers escalate_to_human" |
| `test_harness_p5.py::test_T09_success_resets_consecutive_count` | success resets the count | covered-by | `nodes/execution-verification.test.ts`: "a passing review resets the consecutive failure count of that task" |
| `test_harness_p5.py::test_apply_review_outcome_resets_on_pass` | apply_review_outcome resets on pass | covered-by | `nodes/nodes-p10.test.ts`: "resets the counter and returns a clean pass" |
| `test_harness_p5.py::test_apply_review_outcome_increments_and_carries_failed_dimensions_on_fail` | increments and carries failed dimensions | covered-by | `nodes/execution-verification.test.ts`: "an external outcome carries its failed dimensions and escalates on the second failure" |
| `test_harness_p5.py::test_apply_review_outcome_is_the_same_bookkeeping_review_proposed_change_uses` | same per-task counter as review_proposed_change | covered-by | `nodes/nodes-p10.test.ts`: "increments the same per-task counter reviewProposedChange itself uses" |
| `test_harness_p5.py::test_T10_tool_error_creates_system_error_evidence` | a tool error makes SYSTEM_ERROR evidence, HIGH | covered-by | `nodes/nodes-p10.test.ts`: "tool error → Evidence(reliability=HIGH, evidence_type=SYSTEM_ERROR)" |
| `test_harness_p5.py::test_T10_tool_error_adds_to_observations_not_beliefs` | error evidence goes to observations | covered-by | `nodes/execution-verification.test.ts`: "a tool error fails the task and adds an observation, never a belief" |
| `test_harness_p5.py::test_T10c_system_error_evidence_prefixed_with_canonical_symptom` | canonical symptom prefix | covered-by | `nodes/nodes-p10.test.ts`: "classifies recognized error signatures into a canonical symptom prefix" |
| `test_harness_p5.py::test_T10d_system_error_evidence_unprefixed_when_unrecognized` | unrecognized stays unprefixed | covered-by | `nodes/nodes-p10.test.ts`: "unrecognized error signature leaves the SYSTEM_ERROR observation unprefixed" |
| `test_harness_p5.py::test_T11_successful_execution_records_change_log` | change log entry on success | covered-by | `nodes/execution-verification.test.ts`: "records the change, and leaves the task status of a successful run to the driver" |
| `test_harness_p5.py::test_T12_read_only_change_ephemeral_strategy` | read-only is ephemeral with no rollback ref | covered-by | `nodes/nodes-p10.test.ts`: "ephemeral (read-only) action has no rollback_points entry created" |
| `test_harness_p5.py::test_T13_reversibility_depends_on_change_type_only` | strategy by change type | covered-by | `nodes/execution-verification.test.ts`: "picks the reversibility strategy from the change type" |
| `test_harness_p5.py::test_T13_file_mutation_low_risk_patch_rollback` | file mutation is patch-rollback | covered-by | `nodes/execution-verification.test.ts`: "picks the reversibility strategy from the change type" (asserted by the file_mutation line) |
| `test_harness_p5.py::test_T14_successful_execution_leaves_task_status_to_the_driver` | status left to the driver | covered-by | `nodes/execution-verification.test.ts`: "records the change, and leaves the task status of a successful run to the driver" |
| `test_harness_p5.py::test_T14_task_transitions_to_failed_on_error` | failed on error | covered-by | `nodes/execution-verification.test.ts`: "a tool error fails the task and adds an observation, never a belief" |
| `test_harness_p5.py::test_T22_dep_overlap_high_risk` | execution.action_dep_overlap lists overlapping compressed structures | retire | Python-only list-returning helper over dict-shaped input; the TS twin is MemoryState.action_dep_overlap (boolean), asserted in state/state.test.ts "action_dep_overlap() checks intersection against both compressed_structures[] and pruned_regions[]". No caller outside tests. |
| `test_harness_p5.py::test_T22_pruned_regions_detected` | pruned regions detected | retire | same function; the boolean twin is covered in state/state.test.ts |
| `test_harness_p5.py::test_T23_low_risk_overlap_returns_list_not_exception` | overlap returns a list, no exception | retire | same function |
| `test_harness_p5.py::test_T24_no_overlap_empty_list` | no overlap: empty | retire | same function; boolean false covered in state/state.test.ts |
| `test_harness_p5.py::test_T24_none_memory_state_empty_list` | None memory state: empty | retire | same function (Python None-safe path) |
| `test_harness_p6.py::TestContextCompression::test_T15_action_dep_overlap_detects_pruned_regions` | action_dep_overlap sees pruned regions | retire | same Python-only function as p5 T22-T24; TS: MemoryState.action_dep_overlap in state/state.test.ts "structure present does not mean structure complete" |
| `test_harness_q7_ask_question.py::test_escalate_review_failure_ask_mode_off_is_a_plain_halt` | ask mode off: plain missing_info halt | covered-by | `harness-runtime-review-failure-ask.test.ts`: "ask mode off: the same halt is the plain missing_info escalation" |
| `test_harness_q7_ask_question.py::test_escalate_review_failure_ask_mode_on_two_dimensions_builds_a_question` | ask mode on: a question, one option per dimension | covered-by | `harness-runtime-review-failure-ask.test.ts`: "ask mode on: two failing dimensions become a structured question" |
| `test_harness_q7_ask_question.py::test_escalate_review_failure_single_dimension_or_not_triggered_falls_back` | one dimension falls back; below the limit no halt | covered-by | `harness-runtime-review-failure-ask.test.ts`: "a single failing dimension still falls back to the plain halt" (the "below the consecutive-failure limit: no halt" clause is asserted by nodes-p10.test.ts "second consecutive failure on same task triggers escalate_to_human" (first failure does not)) |
| `test_harness_process_concepts.py::test_t29_list_processes_shape` | list_processes dict shape | covered-by | `harness-process.test.ts`: "the TypeScript helpers give what Python gave" (fixture case "list", captured from process_tools.py (differential: Python is the reference)) |
| `test_harness_process_concepts.py::test_t30_list_processes_sorted` | list sorted by id | covered-by | `harness-process.test.ts`: "the TypeScript helpers give what Python gave" (same case "list": the expected order is the Python order) |
| `test_harness_process_concepts.py::test_t31_load_process_seeds_and_returns_first_step` | load seeds the graph | covered-by | `harness-process.test.ts`: "the TypeScript helpers give what Python gave" (case "load seeds and gives the first step") |
| `test_harness_process_concepts.py::test_t32_load_process_idempotent` | load twice adds nothing | covered-by | `harness-process.test.ts`: "the TypeScript helpers give what Python gave" (case "load twice is idempotent") |
| `test_harness_process_concepts.py::test_t33_load_process_unknown_id_raises` | unknown concept raises | covered-by | `harness-process.test.ts`: "the TypeScript helpers give what Python gave" (case "unknown concept") |
| `test_harness_process_concepts.py::test_t34_get_current_step_returns_none_when_complete` | current step None when all complete | covered-by | `harness-process.test.ts`: "the TypeScript helpers give what Python gave" (cases "current step of an empty graph" and "drain every concept in turn") |
| `test_harness_process_concepts.py::test_t35_complete_step_advances_to_next` | complete_step returns the next step | covered-by | `harness-process.test.ts`: "the TypeScript helpers give what Python gave" (case "drain every concept in turn") |
| `test_harness_process_concepts.py::test_t36_complete_step_unknown_id_raises` | unknown step raises ValueError with the id | covered-by | `harness-process.test.ts`: "the TypeScript helpers give what Python gave" (case "unknown step") |
| `test_harness_ts_parity.py::test_journal_entry_and_failure_class_round_trip` | journal entry fields and failure class | covered-by | `experience-learning.test.ts`: "a success records "completed" and a short verbatim; a failure records failed:<class> and no verbatim" |
| `test_harness_ts_parity.py::test_recovery_attempts_pair_a_failure_with_the_strategy_tried_next` | failure paired with the next strategy | covered-by | `experience-learning.test.ts`: "pairs each entry with the failure directly before it, in step order" |
| `test_harness_ts_parity.py::test_learn_from_journal_moves_weights_and_priors_by_the_learning_rate` | weights and priors move by the learning rate | covered-by | `experience-learning.test.ts`: "first sight of a class initialises every strategy to the prior, then moves only the attempted one"; `experience-learning.test.ts`: "failure-class priors rise for a class seen this run" |
| `test_harness_ts_parity.py::test_state_json_round_trips_with_ts_shaped_fields` | Python state classes round trip (journal_entry_for is one line of it) | covered-by | `harness-run-state.test.ts`: "full toJSON/fromJSON round-trip including all 13 nested state objects" (trim, not delete: replace the `journal_entry_for(...)` line by a JournalEntry(...) literal when experience_learning goes (the file stays: it tests kept state modules)) |
| `test_harness_ts_state_shapes.py::test_fresh_state_matches_ts_schema[x13]` | to_dict() of a fresh state validates against the TS zod schema | retire | Needs the Python producer; the ledger row is already retire/done. TypeScript round trip: harness-run-state.test.ts and harness-runtime-checkpoint-wire.test.ts (zod). tests/service_mode.py RunMirror also uses the schemas (kept). |
| `test_harness_ts_state_shapes.py::test_populated_state_matches_ts_schema[x13]` | a populated run state validates | retire | same |
| `test_harness_ts_state_shapes.py::test_round_trip_is_stable_and_still_ts_shaped[x13]` | round trip is stable | retire | same |
| `test_harness_compiled_nodes_on_runtime_state.py::test_evidence_pipeline_nodes_exec_on_ts_state` | the LOCAL evidence node code text runs on Python state | retire | the thing it tests (local node code on in-process state) disappears with local mode. Service replacement: test_harness_service_mode.py (116 cases, each run against the service) and the compiler golden test |
| `test_harness_compiled_nodes_on_runtime_state.py::test_state_nodes_exec_on_ts_state` | the LOCAL state node code text runs on Python state | retire | same |
| `test_harness_compiled_nodes_on_runtime_state.py::test_verification_gate_output_feeds_the_runtime_gate` | verification gate output feeds the runtime gate | retire | same; the gate-to-runtime hand-over is HarnessRuntime and is covered by harness-runtime-verdict-and-verify-gate.test.ts |
| `test_harness_compiled_nodes_on_runtime_state.py::test_runtime_state_round_trips_through_node_output_shapes` | runtime state round-trips through node output shapes | retire | same; the TS round trip is harness-run-state.test.ts |
| `test_harness_service_process.py::test_the_fixture_is_what_the_python_helpers_give` | the committed fixture equals a fresh capture from process_tools.py | retire | its job is to prove the fixture is Python output; once process_tools.py is deleted the fixture is the frozen reference (record the capture date in packages/node-service/fixtures/process-helpers.cases.json). Keep the file; delete this one test and the lazy import of the helpers |
| `test_harness_service_mode.py::test_service_mode_equals_local[116 cases]` | the service gives what the Python capture gave, case by case | covered-by | `harness-process.test.ts`: "the TypeScript helpers give what Python gave" (the 116 expected values are already frozen in packages/harness/fixtures/canvas-nodes/canvas-nodes.json; the Python run is only the capture (regenerate.mjs/run_py_canvas_nodes.py). It stays after deletion; `_capture.build_state(case["init"])` has to be replaced by the serialized runs it already builds (serialized_runs). New TS side: packages/node-service/src (see note on new tests)) |
| `test_harness_service_mode.py::test_a_flow_gives_the_same_state_in_both_modes[3 runtimes]` | a flow compiled local and service gives the same final state | retire | the comparison needs local mode. The service half stays as "a flow gives this state" with the local expectation frozen in the test |
| `test_harness_service_mode.py::test_a_blocked_run_halts_the_flow_before_a_node_that_acts[3]` | BLOCKED state halts before an acting node (local compile + service compile) | retire | the local half goes; the service half is asserted again by test_generated_harness_export (BLOCKED stops actions, four runtimes) |
| `test_harness_service_mode.py::(other 7 tests: service only)` | run state kept between nodes, reducer, run id order, halts, non-200, bad JSON, helpers served | covered-by | `harness-process.test.ts`: "keeps a run per id" (no Python dependency: they stay unchanged) |
| `test_generated_harness_export.py::(188 tests: 175 + 12 skipped without the mastra runner, +1 D1)` | harness nodes of LangGraph/MAF/CrewAI/Mastra, seeded and read state, BLOCKED stops actions, clean state per run | new-test | `adapter/tests/test_generated_harness_export_service.py`: "test_every_harness_node_runs" (WRITTEN NOW (part 2): the same facts through JSON accessors with no harness import; passes in default, HARNESS_NODES_MODE=service and HARNESS_ABSENT=1. No counterpart: test_runs_that_nothing_can_resume_are_not_kept_for_ever (D1, skipped in service mode already; retention is proven in packages/node-service) and the local branch of test_update_world_model_infers_beliefs_with_the_default_model (D9)) |

### Table 2: the other Python-only harness test files (kept modules; file level)

Failing to collect under `HARNESS_ABSENT=1` because they import a module that is not one of the 11. They stay while the
private planner and `loop.py`/`policy.py` stay (`docs/service-mode-differences.md`, previous section). `disposition/status`
is the row of `scripts/test-ledger.json`; the TypeScript files are its replacement list.

| file | tests | ledger row | replacement or reason |
|---|---|---|---|
| `test_experience_offline_eval.py` | 9 | retire/done | Python-only Postgres promotion pipeline for strategy weights. The nearest TypeScript rule is experienceLearnin |
| `test_harness_c2.py` | 13 | port/done | nodes-c2.test.ts; verify-honesty.test.ts |
| `test_harness_compression_dedupe.py` | 2 | covered-by/done | harness-runtime-token-budget.test.ts |
| `test_harness_conformance_gate.py` | 55 | covered-by/done | conformance-gate.test.ts |
| `test_harness_execution_boundary.py` | 28 | retire/done | Python-only subprocess sandbox (harness/execution_boundary.py). The TypeScript verify() reports syntax/unit as |
| `test_harness_i.py` | 13 | port/done | nodes-i.test.ts; harness-runtime-verdict-and-verify-gate.test.ts |
| `test_harness_invariants.py` | 26 | port/done | invariants.test.ts; investigation.test.ts; memory-inv16.test.ts ... |
| `test_harness_learned_ladder.py` | 13 | covered-by/done | rollback-replan-learned.test.ts |
| `test_harness_p0.py` | 35 | port/open |  |
| `test_harness_p10.py` | 18 | port/done | validate.harness.test.ts; harness-nodes.test.ts |
| `test_harness_p3.py` | 31 | port/done | diagnostics-control-state.test.ts; nodes-p9.test.ts; nodes-p10.test.ts ... |
| `test_harness_p7.py` | 9 | port/done | caller-updates-escalation.test.ts; nodes-p9.test.ts; nodes-p10.test.ts |
| `test_harness_p8.py` | 24 | port/done | warm-start.test.ts; experience-learning.test.ts; strategy-evidence.test.ts ... |
| `test_harness_p9.py` | 18 | port/done | reviewer-output.test.ts; nodes-p11.test.ts |
| `test_harness_provenance.py` | 13 | retire/done | Python-only versioned identity types (harness/provenance.py), used by Python's mechanical checks; the TypeScri |
| `test_harness_q0_ask_question.py` | 12 | covered-by/done | escalate-ask-question.test.ts |
| `test_harness_q1_ask_question.py` | 21 | port/done | ask-question.test.ts; ask-question-halts.test.ts; ask-mode-flag.test.ts |
| `test_harness_q4_ask_question.py` | 7 | port/done | caller-state-q4.test.ts; ask-question-halts.test.ts |
| `test_harness_semantic_hypotheses.py` | 22 | port/done | harness-runtime-semantic-hypotheses.test.ts; harness-runtime-semantic-hypotheses-state.test.ts; lexical-off.test.ts ... |
| `test_harness_state_schema.py` | 53 | None/None |  |
| `test_harness_supervisor_s0.py` | 42 | port/done | supervisor.test.ts; supervisor-stall-edge.test.ts |
| `test_harness_supervisor_s1.py` | 23 | port/done | rollback-replan-supervisor.test.ts; supervisor-stall-edge.test.ts; harness-runtime-stall.test.ts ... |
| `test_harness_supervisor_s3.py` | 17 | port/done | supervisor-stall-edge.test.ts; ask-question.test.ts |
| `test_harness_supervisor_s4.py` | 18 | port/done | investigation.test.ts; supervisor-stall-edge.test.ts; supervisor.test.ts |
| `test_harness_supervisor_s6.py` | 8 | port/done | supervisor-stall-edge.test.ts; supervisor.test.ts |
| `test_harness_supervisor_s8.py` | 8 | port/done | requeue-failed-leaves.test.ts; supervisor-stall-edge.test.ts; rollback-replan-supervisor.test.ts ... |
| `test_harness_verification.py` | 27 | port/done | verify-honesty.test.ts; nodes-p10.test.ts; nodes-c2.test.ts ... |
| `test_lexical_consolidation_drift.py` | 5 | port/done | nodes-p8.test.ts; nodes-p11.test.ts; lexical-off-switched-on.test.ts |
| `test_script_utils.py` | 17 | covered-by/done | script-utils.test.ts; patterns.test.ts |
| `test_semantic_checks.py` | 14 | port/done | failure-mode-matcher.test.ts; contradiction-checker.test.ts; semantic-checks-ported.test.ts |

Two of them have no finished ledger row: `test_harness_p0.py` is `port/open` (the T20/T21 harness-state API tests have no
other home yet; they test `state_store` and `escalation`) and `test_harness_state_schema.py` has no ledger row at all
(53 tests of the generated state schema, a Python/TypeScript sync check). Both are listed for the owner in
`docs/retire-local-mode-plan.md`, "Open".

### Part 2: the rewrite of `test_generated_harness_export.py`

`adapter/tests/test_generated_harness_export_service.py` (187 tests, 175 pass and 12 skip here because the mastra runner is
not built, as in the old file) asserts the same facts with no `harness` import. A test seeds a run with
`export.seed(lambda state: ...)` (a change to the JSON of the run: `worldModel`, `evidenceStore`, `taskGraph`, ...; it is
written to the service with `replace` before the run) and reads `export.state` / `export.run` (`GET /v1/harness/runs/<id>`)
after it; contradictions, evidence, beliefs and tasks are TypeScript-shape dicts. It always compiles with
`harness_nodes='service'`, starts a node service of its own when the session has none, and passes in the default mode, in
`HARNESS_NODES_MODE=service` and in `HARNESS_ABSENT=1` (it is not in `ABSENT_NEEDS_HARNESS`). The old file is untouched and
still passes. About 60 assertions read Python objects in the old file; all of them have a JSON equivalent. **No
service-mode equivalent for**: (1) `test_runs_that_nothing_can_resume_are_not_kept_for_ever` (D1: the in-process run table
`_harness_runs` and `_HARNESS_RUNS_KEPT`; the service's retention is proven in `packages/node-service`); (2) the local
branch of `test_update_world_model_infers_beliefs_with_the_default_model` (the flow's own `_make_llm`/`_invoke_with_trace`;
D9: the service's model client is asked instead, which the service branch asserts); (3) everything that needed the live
`HarnessRunState` object (`export.harness.<attr>.<method>()`): D11, the snapshot is read-only, which is why the seeds are
JSON changes. Local-mode assertions that Python objects were *identical* (`is not`) became "two run ids".
