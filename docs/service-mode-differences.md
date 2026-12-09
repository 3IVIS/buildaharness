# Service mode: differences from local mode

Proof 2 of the Python to TypeScript conversion (`plans/buildaharness_app_design_plan.md`, "Python to TypeScript: replacement
work"). Service mode is the compiler mode `harnessNodes: 'service'` (adapter: `harness_nodes: service` in a request, or
`HARNESS_NODES_MODE=service`): the harness canvas nodes of LangGraph, CrewAI and Microsoft Agent Framework flows are calls
to the node service, not code that runs on the in-process Python `harness` package. Local mode is the default and is
unchanged.

## How the proof runs

`HARNESS_NODES_MODE=service pytest <the suites below>` (CI job `service-mode-proof`, with `REQUIRE_NODE_SERVICE=1`).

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
| D5 | Not served: `list_processes`, `load_process`, `get_current_step`, `complete_step`, `harness_state`, the process helpers of `harness.process_tools`. A flow that names them as a `fn_ref` is **refused at compile time** in service mode; the client's stubs raise `HarnessServiceUnsupported` otherwise. `harness.start` and the in-process loop are not part of the canvas nodes. | Accepted: a `process_concept` node does what the helpers were used for. Refusal is tested in `packages/compiler/src/harness-service.test.ts`. (no test) |
| D6 | A Microsoft Agent Framework resume runs the flow again from the start. In-process that builds a fresh harness state each time, so the evidence before the pause appears once. In service mode the web adapter gives each attempt its own run (`<job>` then `<job>.r<n>`), which is the same. With `HARNESS_RUN_ID` set (one run for every attempt) the nodes before the pause run again on the same run and **add their evidence again** (`hello` three times, not two). LangGraph is unaffected (its run id is in the checkpointed flow state; a resume continues the run). | Accepted; the default is the equivalent one. Asserted in `test_harness_service_resume.py::test_maf_a_pinned_run_id_keeps_one_run_across_attempts` (not skipped). (no test) |
| D7 | Error text. A node that fails says `harness node <type>: the node service refused (422 node_failed) <Name: text>` where `Name` is the TypeScript error class (`ZodError`, ...), not the Python exception name. The halt is the client's own `EscalationHalt`/`SurfaceBlocker` (same fields and message, `Escalation halt: <reason>`) when the `harness` package is not importable, the harness package's own class when it is. Tests that catch it take the class from `_halts()`. | Accepted. (no test) |
| D8 | `experience_store_node` copies Python's `warm_start(...)` call, which raises when the store holds class priors or strategy weights. It does the same (`node_failed`); an empty store works; `experience_store: "shared"` is the service's file store. | Accepted, documented in `docs/node-service-harness-api.md`. (no test) |
| D9 | Belief inference (`update_world_model`, `integration_mode: infer_beliefs`) asks the **service's** model client (`NODE_SERVICE_MODEL_URL`, `NODE_SERVICE_MODEL_KEY`; in compose LiteLLM), with the flow's `model_defaults.model`; it does not go through the flow's `_make_llm`/`_invoke_with_trace`, so the call is not a span of the flow's Langfuse trace and per-flow model credentials are not used. Without a model no beliefs are inferred (as Python when its call fails). The test asserts the model name and the beliefs against a scripted endpoint. | Accepted for the flip; tracing the call is follow-up work (see below). (no test) |
| D10 | Each harness node is one HTTP call (latency), and a service that is down or refuses fails the run at that node; nothing falls back to local code. | Accepted by design (`docs/node-service-harness-api.md`). (no test) |

`GET /run/{job}/harness-state` and `POST /run/{job}/escalation/respond` use the Python `state_store` (Postgres). Generated
code never wrote to it in either mode, so nothing changes; a service-mode run's state is read from the service
(`GET /v1/harness/runs/<job id>`, or `<job id>.r<n>`).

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


## Remaining work for the default flip PR

The default flip is a separate PR (owner's yes). What it still needs, in order:

1. **Decide D9.** Belief inference runs on the service's model client. Either give the service the flow's model route and
   a way to write the call into the flow's Langfuse trace (a `trace_id`/headers field of the node request), or accept
   that node-level model calls are not spans. Also decide who owns `NODE_SERVICE_MODEL_KEY` per organisation.
2. **Flip the defaults.** `HARNESS_NODES_MODE` default `service` in `compiler.py`, `docker-compose.yml` and
   `.env.example`; take `node-service` out of its profile and make the adapter's `depends_on` required; make
   `scripts/setup-env.sh` and `scripts/check-env.sh` require `NODE_SERVICE_SECRET`; document in `docs/deployment.md`.
   One more reason to decide first: a plain `docker compose up` then starts a ninth long-running service.
3. **Run the whole adapter suite once with the default flipped** (not only the files above), and the CI `exports` job
   with a harness flow. The exports job reads its cases from `spec/support.json`, which has no harness flow, so a case
   (flow, scripted model, expected outcome) has to be added there by the owner of that file; until then the harness flow
   is exercised in the exports frameworks only through `service-mode-proof` (`run_export.py` subprocesses).
4. **Production service**: persistent volume and backup of `node_service_data` (runs, shared experience store), retention
   (`maxRuns` 1000) against the number of concurrent paused flows, health/restart policy, the secret rotation, and a
   decision on running more than one adapter worker (a run id is global, so several workers can share one service; the
   adapter's own paused-flow memory `_lg_runtime_state` / `_maf_runtime_state` is still per process, as before).
5. **Deletion batch D-A** (only after 1 to 4 and one green CI run on the flipped default): `harness/runtime.py`, the
   modules it alone uses, the `__init__.py` re-exports and `build_harness_run_state` -- but note what still imports the
   Python harness: `run_api.py` (`harness.process_concept` registry check at `POST /run`, the harness-state and
   escalation endpoints through `harness.state_store`/`harness.escalation`), the conformance comparators and the tests
   that build state with it (`RunMirror` uses `HarnessRunState`, `build_harness_run_state`, and the structures'
   `from_dict`). Those uses must move first (the process-concept check to the service or the TypeScript registry; the
   mirror to reading the service's JSON). The frozen-python check loosens only by the files actually deleted.
6. **Unserved functions** (D5): decide whether `list_processes`, `load_process`, `get_current_step`, `complete_step`
   get service endpoints or the flows that use them are migrated to `process_concept`; today the compiler refuses them in
   service mode.
7. **Keep the proof live after the flip**: keep one job running the harness suites with `HARNESS_NODES_MODE=local` until
   the Python code is deleted, then drop the `local_only` marks (every row D1 and D3 disappears with the Python).

