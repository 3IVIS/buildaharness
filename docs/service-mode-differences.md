# Service mode: differences from local mode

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
| D1 | `harness_state()`, `_harness_runs` and `_HARNESS_RUNS_KEPT` limit of the in-process run table do not exist; the service keeps its own runs (newest 1000, checkpointed runs never dropped). One test is skipped: `test_runs_that_nothing_can_resume_are_not_kept_for_ever`. | Accepted. The service's retention is proven in `packages/node-service` (run store tests). |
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
