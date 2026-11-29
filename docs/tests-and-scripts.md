# Tests and Scripts

Complete reference for the buildaharness test suites and helper scripts.

---

## Running the tests

```bash
# Frontend — Vitest (root run covers src/ and every packages/* workspace, no server needed)
npm test

# A single workspace
npm run test:aielia      # also test:canvas, test:runtime, test:react, test:harness, test:chat-ui
npm test --workspace=packages/proxy

# Adapter — full suite (1764 tests, SQLite in-memory, no server needed)
pytest adapter/tests/ -v

# Adapter — harness phase unit tests (P0–P10 + process concepts + primitives, 521 tests, infrastructure-free)
# (drop --noconftest for test_harness_p0.py: three of its tests use the conftest `client` fixture)
PYTHONPATH=adapter python3.12 -m pytest adapter/tests/test_harness_p*.py adapter/tests/test_harness_process_concepts.py adapter/tests/test_harness_primitives.py -v

# Adapter — harness integration + E2E + invariants (126 tests, all infrastructure-free)
PYTHONPATH=adapter python3.12 -m pytest adapter/tests/test_harness_integration_*.py adapter/tests/test_harness_e2e.py adapter/tests/test_harness_invariants.py -v --noconftest

# Adapter — harness benchmarks (50 runs per operation; not part of the pytest suite)
PYTHONPATH=adapter python3.12 adapter/tests/benchmark_harness.py

# Single file
pytest adapter/tests/test_maf_adapter.py -v
pytest adapter/tests/test_debate_agent_a2a_flow.py -v
```

No running stack is required for any of the above. The adapter tests use an in-memory SQLite database and mock all LLM/external calls. All harness tests are infrastructure-free (no Postgres, no LLM calls). Current totals are tracked in [`stats.md`](./stats.md) (generated; do not hand-edit).

---

## Adapter — integration tests (`adapter/tests/`)

1764 tests across `adapter/tests/` in total (the harness suites below account for 1018 of them, agent memory for about 210). All run without Docker, Postgres, or real LLM keys. The tables below list the main files rather than every one; per-file counts are from `pytest --collect-only`.

### API and infrastructure tests

| File | Tests | What it covers |
|---|---|---|
| `test_auth.py` | 13 | `POST /auth/register`, `POST /auth/login`, `GET /auth/me` — JWT issued, email uniqueness, bad credentials |
| `test_logout.py` | 6 | `POST /auth/logout` — 204 response, jti field in tokens, revocation contract |
| `test_flows.py` | 9 | `/flows` CRUD — save, get, list, version bump, ownership isolation |
| `test_spec_and_compile.py` | 36 | `validate_spec` rules · `POST /compile` auth + routing · `_build_initial_state` · security headers |
| `test_deploy.py` | 24 | Unified one-click deploy (REST + MCP + A2A) — deploy, redeploy, undeploy, ownership guards, MCP manifest shape, `POST /flows/{id}/invoke` |
| `test_job_store.py` | 11 | Postgres job store — create, status, TTL eviction, isolation between users, A2A task rows |
| `test_eval.py` | 18 | `/eval/score`, `/eval/feedback`, `/eval/templates`, `/eval/scores` — auth guards, 404 on wrong owner |
| `test_prompts.py` | 13 | `/prompts` list + fetch · `resolve_prompts()` — cache hit/miss, mixed flows, graceful fallback |
| `test_logout.py` | 6 | Token revocation contract in TESTING mode (Redis no-op) |

### Auth and multi-tenancy tests

| File | Tests | What it covers |
|---|---|---|
| `test_sso.py` | 30 | OIDC login, callback, user provisioning, group→role mapping, token refresh with replay prevention, SCIM 2.0 (list/get/deactivate), SSO-provisioned account login block |
| `test_namespacing.py` | 38 | Personal org auto-creation, org CRUD, member roles, Langfuse key management, last-admin guard, flow isolation across orgs, multi-tenant `X-Org-Id` header routing |
| `test_teams.py` | 22 | Team creation, membership, role assignment, team-scoped flow sharing |
| `test_marketplace.py` | 20 | Component marketplace — publish, search, filter, install, duplicate slug guard, install count increment |

### A2A protocol tests

| File | Tests | What it covers |
|---|---|---|
| `test_a2a.py` | 28 | `generate_agent_card()` · `GET /.well-known/agent/{id}.json` · `POST /deploy/a2a/{id}` (deploy, idempotent, 400 when disabled, 403 wrong owner) · `DELETE /deploy/a2a/{id}` · `POST /a2a/{id}/tasks/send` (202, 400, 409 duplicate, 422 empty id) · `GET /a2a/{id}/tasks/{task_id}` · `GET /a2a/{id}/tasks/{task_id}/events` (SSE auth guard) |

### Adapter / codegen tests

| File | Tests | What it covers |
|---|---|---|
| `test_maf_adapter.py` | 42 | MS Agent Framework adapter — all node types (14 execution + 13 harness), `agent_debate → AgentGroupChat`, `agent_role → ChatCompletionAgent`, `hitl_breakpoint → _HitlPause`, `parallel_fork/join → asyncio.gather`, condition routing, `POST /compile?runtime=microsoft_agent_framework`, HITL resume, `NODE_SUPPORT_MATRIX` |
| `test_mastra_runner.py` | 11 | Mastra sidecar integration — `/runtimes` reports mastra executable, `POST /run?runtime=mastra` creates a job, background task drives job to `done`/`error`, sidecar-unreachable error path |

| `test_export_golden.py` | 149 | The code each adapter generates for every baseline flow, saved as golden files |
| `test_export_support.py` | 100 | Runs the exported code in all four frameworks against a scripted model and compares with `spec/support.json` (set `EXPORT_BASELINE=1`) |

### Example flow end-to-end tests

These tests compile each reference flow spec through all four adapters, then execute the generated code with mocked LLMs — no real API keys or running services needed.

| File | Tests | Flow | What it covers |
|---|---|---|---|
| `test_rag_flow.py` | 34 | [01 — RAG Agent](../flows/01-rag-agent-flow.json) | Compile (all 4 adapters) · LangGraph e2e with seeded Wikipedia chunks · `memory_read` semantic · `transform fn_ref` · retrieval answer contains expected content |
| `test_content_moderation_flow.py` | 33 | [02 — Content Moderation + HITL](../flows/02-content-moderation-hitl-flow.json) | Compile (all 4 adapters) · LangGraph e2e low/medium/high severity · HITL `interrupt()` + `Command(resume=...)` · MAF `_HitlPause` raised and `node_id` correct |
| `test_parallel_risk_assessment_flow.py` | 35 | [03 — Parallel Risk Assessment](../flows/03-parallel-risk-assessment-flow.json) | Compile (all 4 adapters) · LangGraph e2e `parallel_fork/join` · MAF `asyncio.gather` fan-out · OTel/Langfuse tracing setup · synthesise node receives all branch results |
| `test_debate_agent_a2a_flow.py` | 47 | [05 — Debate Agent + A2A](../flows/05-debate-agent-a2a-flow.json) | A2A AgentCard unit tests · Compile (all 4 adapters) · MAF `AgentGroupChat` native + VERDICT termination · LangGraph node-level tests for `prepare_position`, turn-loop termination, and `format_output` mapping |

#### What the compile tests verify (per adapter, per flow)

Each flow test class (`TestLangGraphCompile`, `TestMAFCompile`, `TestCrewAICompile`, `TestMastraCompile`) verifies that the generated code:

- Contains the expected node function names
- Wires graph edges correctly
- Emits the right adapter-specific primitives (e.g. `interrupt()` for LangGraph HITL, `_HitlPause` for MAF, `suspend()` for Mastra)
- Emits the correct warning count for partially-supported node types
- Includes telemetry setup when `flow_config.telemetry.enabled = true`

---

---

## Adapter — harness tests (`adapter/tests/test_harness_*.py`)

1018 tests across `adapter/tests/test_harness_*.py`. All infrastructure-free — no Postgres, no LLM keys, no running services. Most files also run with `--noconftest` (skipping the SQLite fixtures in `conftest.py`); a handful (for example three tests in `test_harness_p0.py` and some in `test_harness_q3_ask_question.py`) use the conftest `client` fixture and need it.

### Phase unit tests

| File | Tests | What it covers |
|---|---|---|
| `test_harness_p0.py` | 35 | Foundation: `WorldModel`, `generation_id`, staleness tracking, `CallerState`, `OutputContract` stubs, `HarnessRunState` |
| `test_harness_p1.py` | 28 | Evidence: `Evidence`, `EvidenceStore`, tool reliability envelopes, `ToolAvailabilityManifest`, hypothesis generation (4 sources), elimination policy, diversity enforcement |
| `test_harness_p2.py` | 30 | World Model ops: `integrate_evidence`, `BeliefDepGraph`, belief propagation, contradiction detection (pairwise / temporal / abstraction), resolution policy, staleness sweep |
| `test_harness_p3.py` | 31 | Diagnostics: 10 normalised sub-dimensions, `resolve_control_state` 5-tier, deadlock detection, `select_best_action`, `run_one_iteration` |
| `test_harness_p4.py` | 14 | Planning: `TaskGraph`, 6-state task status, `ConflictProbabilityCache`, `parallel_merge`, `reconcile_parallel_branches` |
| `test_harness_p5.py` | 48 | Execution: risk estimation, VOI gating, `verify` (9 layers), `review_gate` (5 dimensions), `execute`, `ReversibilityStrategy`, `contract_shadow_check` |
| `test_harness_p6.py` | 27 | Recovery: `StrategyState`, `FailureModeLibrary`, `cannot_make_progress` (4 stall proxies), `diagnose_and_replan`, `compress_memory`, `check_max_steps` |
| `test_harness_p7.py` | 9 | Caller updates & escalation: `UpdateChannel`, `check_external_updates`, `apply_constraint_change_propagation`, `escalate`, `await_clarification` |
| `test_harness_p8.py` | 24 | Experience store: `warm_start`, `update_experience_store`, softmax strategy weights, no-op path when `experience_store.available = False` |
| `test_harness_p9.py` | 18 | Reviewer pass: `seed_adversarial_prior`, `compute_causal_proximity`, `reviewer_pass` (10-step), adversarial prior discarded after use (INV-09), `completion_check_final`, `validate_output_contract` |
| `test_harness_p10.py` | 30 | Canvas node compilers: all 9 harness node types — schema validation + `exec()` correctness, `HARNESS_NODE_COMPILERS` dispatch table |
| `test_harness_process_concepts.py` | 38 | Process concepts: `ProcessConcept`, `ProcessRegistry`, `seed_task_graph`, `load_process`, `get_current_step`, `complete_step`, idempotency (INV-PC-05), hard error on missing concept (INV-PC-04) |
| `test_harness_primitives.py` | 69 | G-series primitives: `TurnContextBootstrap` (G-2), `FeedbackPreferenceExtractor` (G-3), `MultiSourceDiversityReducer` (G-4), `TaxonomyClassifier` (G-5), `SessionCloseFactory` (G-6) |

### Later harness test files (not covered by the table above)

Beyond the phase files, `adapter/tests/` also holds per-feature harness suites: `test_harness_supervisor_s0/s1/s3/s4/s6/s8.py` (Trajectory Supervisor), `test_harness_q{0,1,3,4,7}_ask_question.py` (ask-question mechanism), `test_harness_runtime.py`, `test_harness_checkpoint.py`, `test_harness_execution_boundary.py` (bounded subprocess checks), `test_harness_verification.py`, `test_harness_provenance.py`, `test_harness_conformance_gate.py`, `test_harness_ts_parity.py` / `test_harness_ts_state_shapes.py` (Python/TypeScript shape parity), `test_harness_retry_system_errors.py`, `test_harness_semantic_hypotheses.py`, `test_harness_lexical_default_off.py`, and others. The agent-memory twin has `test_agent_memory_*.py` and `test_memory_api.py`; `test_capability_manifest.py` covers the per-adapter capability grades.

### Integration, E2E, and invariant tests

| File | Tests | What it covers |
|---|---|---|
| `test_harness_integration_LG.py` | 16 | LangGraph adapter: harness spec compiles, preamble generated, all 12 node types compile, non-harness path unaffected |
| `test_harness_integration_CR.py` | 16 | CrewAI adapter: same 4 checks |
| `test_harness_integration_MA.py` | 16 | Mastra adapter: same 4 checks (TypeScript stubs) |
| `test_harness_integration_MAF.py` | 16 | MS Agent Framework adapter: same 4 checks |
| `test_harness_e2e.py` | 32 | 8 scenarios × 4 frameworks: happy path, BLOCKED escalation, recovery cycle, warm-start, parallel branch merge, context compression, reviewer re-entry, max_steps budget |
| `test_harness_invariants.py` | 30 | INV-01 through INV-10 as permanent CI gate — black-box observable-behaviour assertions; includes multi-case tests for INV-03, INV-04, INV-05, INV-06, INV-10 and three plan-level invariant tests |

INV-11 through INV-18 (added by the harness-consolidation plan, ADR-003) live in their own per-phase test files instead of `test_harness_invariants.py`: `test_harness_c2.py` / `nodes-c2.test.ts` (INV-12), `turn-policy.test.ts` (INV-14), `harness-runtime-suspend.test.ts` (INV-15), `memory-tiers.test.ts` (INV-16), `test_harness_h.py` / `nodes-h.test.ts` (INV-17), `test_harness_i.py` / `nodes-i.test.ts` (INV-18). INV-11 (`Diagnostics.provenance`) lives in `test_harness_c2.py` / `nodes-c2.test.ts` plus a pair in `test_harness_invariants.py`; INV-13 (TS/Python resolver conformance as an invariant) is `scripts/harness-conformance/compare.mjs` plus `test_harness_conformance_gate.py` / `conformance-gate.test.ts`. See `docs/architecture.md` for each invariant's statement.

### Performance benchmarks

`adapter/tests/benchmark_harness.py` — 50-run benchmarks with `time.perf_counter()`. Results as measured at P11 (a point-in-time run; re-run the script for current figures):

| Operation | Mean (ms) | Target | Status |
|---|---|---|---|
| `run_one_iteration` (full loop overhead) | 0.11 | < 500 ms | **✓** |
| `generate_hypotheses` | 0.23 | < 200 ms | **✓** |
| `propagate_beliefs` | < 0.01 | < 100 ms | **✓** |

Harness adds negligible overhead relative to any LLM inference call. See `docs/harness_benchmark_report.md` for full results.

---

## Frontend tests

Run with `npm test` (Vitest). The root run aggregates `src/` and every `packages/*` workspace (a few Ink-based Aielia TUI tests are excluded there and run under `npm run test:aielia`); the current count is in [`stats.md`](./stats.md). Two representative files:

| File | What it covers |
|---|---|
| `src/spec/schema.test.ts` | `parseFlowSpec` / `assertFlowSpec` round-trips · all 14 node types · edge types · `validateCrossRefs` · invalid spec rejection · all example flows pass validation |
| `packages/canvas/src/store/create.test.ts` | `createCanvasStore` isolation · `onSpecChange` subscription · `loadFlow → exportSpec` round-trip · undo/redo · multiple simultaneous instances don't share state |

---

## Scripts (`scripts/`)

All scripts run from the project root. Credentials are read from `.env` unless overridden by environment variables.

### Setup and environment

| Script | Purpose |
|---|---|
| `setup-env.sh` | First-time and repair setup — generates secrets, writes `.env` and `.env.local`, optionally creates the Python venv (`adapter/.venv`). Safe to re-run: existing real values are never overwritten. |
| `check-env.sh` | Validates required secrets in `.env` (set, not a placeholder, correct format and length), `.env.local` and `.env.bak` consistency. Exits 1 if any check fails; only warns about a missing LLM key, empty `MASTRA_RUNNER_API_KEY` or empty `EXTRA_CALLABLE_MODULES`. |
| `reset-volumes.sh` | Stops all containers and wipes the Postgres, Redis, and ClickHouse data volumes (not MinIO or Qdrant). Use when Postgres rejects a password after a secret rotation. **All data in those volumes is lost.** |
| `setup-ollama.sh` | Tests all four adapters end-to-end against a local Ollama server using `flows/06-ollama-simple-flow.json`. Supports `RUNTIME=langgraph` to target a single adapter and `TEST_EMAIL` / `TEST_PASSWORD` for non-interactive CI use. Takes the model and topic as positional arguments. |

### Running flows

| Script | Purpose |
|---|---|
| `run.sh` | Unified flow runner for any adapter. Usage: `./scripts/run.sh [--runtime <adapter>] <spec-file.json> [key=value ...]`. Follows the job to completion and handles HITL pause/resume interactively. Falls back to `runtime_hints.preferred_adapter` from the spec when `--runtime` is omitted. |
| `run_langgraph.sh` | LangGraph-specific wrapper (default spec `flow-plan-execute.json`, resolved relative to the current directory). Prompts for credentials, submits the flow, handles HITL pauses, and streams node events. |
| `run_mastra.sh` | Mastra-specific wrapper. Same as above; communicates with the Node.js sidecar. |
| `run_maf.sh` | MS Agent Framework wrapper. Re-sends the full spec on resume so the server can recompile after a restart. |
| `run_crewai.sh` | CrewAI wrapper. Note: CrewAI handles `human_input=True` natively within the crew; the job will not pause for external HITL input. |

All run scripts accept `BASE_URL` (default `http://localhost:8000`) and `POLL_INTERVAL`. Only `run.sh` skips the credential prompt, via `EMAIL` / `PASSWORD`; the `run_<adapter>.sh` wrappers always prompt. Among the verify scripts, only `verify_llm.sh` and `verify_prompts.sh` (plus `setup-ollama.sh`) accept `TEST_EMAIL` / `TEST_PASSWORD`.

### Verification and regression

| Script | What it checks |
|---|---|
| `verify_services.sh` | Every Docker container is running and healthy · HTTP endpoints respond correctly · Redis PING · PostgreSQL `pg_isready` · Langfuse API auth · inter-service connectivity from inside the adapter container |
| `verify_llm.sh` | Three-layer LLM path test: Layer 1 — Ollama direct (`localhost:11434`); Layer 2 — LiteLLM proxy (`localhost:4000`); Layer 3 — adapter flow execution. Each layer can fail independently for precise diagnosis. |
| `verify_hitl.sh` | HITL regression for LangGraph, Mastra, and MAF using `flows/07-minimal-hitl-test-flow.json` (no LLM, always pauses). Submits → polls for `paused` → asserts `hitl_state` fields → resumes → polls for `done` → asserts non-empty result. |
| `verify_observability.sh` | Langfuse tracing for all four runtimes — submits the Ollama simple flow, polls to completion, asserts `trace_id` and `trace_url` are present, waits for OTel batch flush, then verifies the trace appears in Langfuse. |
| `verify_prompts.sh` | Three-layer Langfuse prompt test: Layer 1 — Langfuse REST API directly (Basic auth); Layer 2 — adapter HTTP proxy (`GET /prompts`); Layer 3 — adapter SDK resolve during a real job (`prompt_ref` in spec). Catches SDK credential failures that the HTTP proxy cannot detect. |

### Data utilities

| Script | Purpose |
|---|---|
| `ingest_rag_data.py` | Seeds the Qdrant `knowledge_base` collection with five Wikipedia articles split into 250-word chunks (50-word overlap). Used to populate data for RAG flow testing. Configurable via `QDRANT_URL`, `EMBED_BASE_URL`, `EMBED_MODEL`, and `COLLECTION` environment variables. |

### Repository checks (Node)

| Script | What it checks |
|---|---|
| `check-schema-sync.mjs` | The canvas copy of the schema exports the same names as the canonical `spec/schema.ts` (and the runtime package copy matches the canvas package copy) |
| `check-memory-core-sync.mjs` | `spec/memory-core.json` generated files are fresh and the TS contract test passes |
| `check-lexical-patterns-sync.mjs` | Lexical pattern JSON files that exist in two copies stay identical |
| `check-lexical-gates.mjs` / `lexical-gate-scan.mjs` | Scans shipped source for natural-language regex/keyword decisions not registered in `lexical-gates.json` |
| `check-model-defaults.mjs` | Per-provider default model ids live only in `packages/runtime/src/model-defaults.ts` |
| `check-cli-version-sync.mjs` | `packages/aielia/src/version.ts` matches `packages/aielia/package.json` |
| `check-security-docs.mjs` | `SECURITY.md` and `docs/threat-model.md` exist and the boundaries they name still exist in code |
| `check-comparison-claims.mjs` | Factual claims on the comparison page and README still match the code |
| `gen-stats.mjs` | Regenerates `docs/stats.md` and the counts quoted in the READMEs and docs (`--check` verifies it is current; this is what CI runs) |
| `generate-aielia-manifest.mjs` | Builds the `aielia-latest.json` update manifest (run by the publish workflow) |
| `harness-conformance/` | Runs the TypeScript and Python harness over shared fixtures and compares results (`compare*.mjs`, known discrepancies in `known-discrepancies*.json`) |

---

## Test configuration

The adapter test suite is configured in `adapter/tests/conftest.py`:

- Uses an **in-memory SQLite database** (not Postgres) — no Docker or running DB needed
- Sets `TESTING=true` which disables Redis checks, skips real Langfuse SDK calls, and uses per-call unique rate-limit keys
- Provides `client` (async HTTPX test client), `auth_headers`, and `db_engine` fixtures shared across all test files
