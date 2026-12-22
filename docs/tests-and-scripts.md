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

# Adapter — full suite (2035 tests, SQLite in-memory, no stack needed)
pytest adapter/tests/ -v

# Adapter — what is left of the harness files (FlowSpec migration, harness-state and escalation endpoints, compile switches)
pytest adapter/tests/test_harness_p0.py adapter/tests/test_harness_state_schema.py adapter/tests/test_harness_q3_ask_question.py \
  adapter/tests/test_harness_integration_*.py adapter/tests/test_service_mode_ledger.py -v

# Single file
pytest adapter/tests/test_maf_adapter.py -v
pytest adapter/tests/test_debate_agent_a2a_flow.py -v
```

No running stack is required for any of the above. The adapter tests use an in-memory SQLite database and mock all LLM/external calls. All harness tests are infrastructure-free (no Postgres, no LLM calls). Current totals are tracked in [`stats.md`](./stats.md) (generated; do not hand-edit).

---

## Adapter — integration tests (`adapter/tests/`)

2035 tests across `adapter/tests/` in total (the count in [`stats.md`](./stats.md)). All run without Docker, Postgres, or real LLM keys. Some start a real `packages/node-service` or `packages/memory-service` process and need their builds (`npm run build -w packages/node-service`, `-w packages/memory-service`; `npm ci` builds the compiler): without a build they skip with the reason, or fail under `REQUIRE_NODE_SERVICE=1` / `MEMORY_PROXY_REQUIRED=1`. The tables below list the main files rather than every one; per-file counts are from `pytest --collect-only`.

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
| `test_maf_adapter.py` | 43 | MS Agent Framework adapter — the node types (execution and harness), `agent_debate → AgentGroupChat`, `agent_role → ChatCompletionAgent`, `hitl_breakpoint → _HitlPause`, `parallel_fork/join → asyncio.gather`, condition routing, `POST /compile?runtime=microsoft_agent_framework`, HITL resume, `NODE_SUPPORT_MATRIX` |
| `test_memory_proxy.py`, `test_memory_proxy_api.py`, `test_memory_rest_cases.py` | 63 + 20 + 1 | The `/memory/*` proxy to `packages/memory-service`: header and query forwarding, 503 without `MEMORY_SERVICE_KEY`, 502 when the service is down, and the language-neutral REST cases (`spec/memory-rest-cases.json`) run through a real service |
| `test_generated_harness_export_service.py` | 187 | Harness nodes of the LangGraph, MAF and CrewAI exports run against a real node service |
| `test_mastra_runner.py` | 11 | Mastra sidecar integration — `/runtimes` reports mastra executable, `POST /run?runtime=mastra` creates a job, background task drives job to `done`/`error`, sidecar-unreachable error path |

| `test_export_golden.py` | 181 | The code each adapter generates for every baseline flow, saved as golden files |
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

The Python harness is deleted (2026-12-10: local mode, the private planner, `loop.py`, `policy.py` and every module only they
kept; `adapter/harness/` holds only `langfuse_tracing.py`), and so are the tests that imported it (about 14,000 lines in 40
files, and `benchmark_harness.py`). The harness is TypeScript: its tests are in `packages/harness`, `packages/node-service`
and `packages/compiler`. `scripts/test-ledger.json` says, file by file, which TypeScript test took over (`port`, `covered-by`)
or why the behaviour was retired (`retire`). The harness files `adapter/tests` still has:

| File | What it covers |
|---|---|
| `test_harness_p0.py` | FlowSpec migration of the reference flows (needs Node), the adapter's refusal of a harness node without `harness_meta.enabled`, and the harness-state endpoints (T20, T21) |
| `test_harness_state_schema.py` | The schema-backed harness-state layer (`adapter/harness_state_layer.py`): a TypeScript `HarnessRunState.toJSON()` round trip, which documents are accepted or rejected, `validateAskResponse` semantics |
| `test_harness_q3_ask_question.py` | `POST /run/{id}/escalation/respond` with batched questions |
| `test_harness_integration_{LG,CR,MA,MAF}.py` | Each adapter compiles a harness flow against the node service (client preamble, node functions, non-harness path unaffected) |
| `test_harness_service_{mode,process,resume,auto}.py`, `test_service_mode_ledger.py`, `test_compile_service_note.py` | Service mode, the only mode: the client, process helpers, resume, the compile switch (`local` refused), the node service's operating knobs (SIGTERM, run limit, request log, health) against a real service process, and the client-module note in `/compile` warnings |

There is no performance benchmark any more (`benchmark_harness.py` was retired with `loop.py`).

---

## Frontend tests

Run with `npm test` (Vitest). The root run aggregates `src/` and every `packages/*` workspace (a few Ink-based Aielia TUI tests are excluded there and run under `npm run test:aielia`); the current count is in [`stats.md`](./stats.md). Two representative files:

| File | What it covers |
|---|---|
| `src/spec/schema.test.ts` | `parseFlowSpec` / `assertFlowSpec` round-trips · the node types · edge types · `validateCrossRefs` · invalid spec rejection · all example flows pass validation |
| `packages/canvas/src/store/create.test.ts` | `createCanvasStore` isolation · `onSpecChange` subscription · `loadFlow → exportSpec` round-trip · undo/redo · multiple simultaneous instances don't share state |

---

## The Studio's checks

The Studio (`src/studio`, `src/design`, `src/components/whole-app`) is checked in a real browser, not only by unit tests. Build it first:

```bash
node scripts/build-templates.mjs                       # the sample apps' bundles (needs the libraries built)
VITE_STUDIO_ONLY=1 npx vite build --outDir /tmp/studio-dist
node scripts/studio-evidence.mjs /tmp/studio-dist      # about 125 named checks; BROWSER=firefox or BROWSER=webkit for the others
node scripts/a11y-check.mjs /tmp/studio-dist           # axe-core over every route, every disclosure opened
node scripts/check-contrast.mjs                        # the Studio's colour pairs against WCAG AA
node scripts/sandbox-check.mjs                         # the sandbox that runs a design's cases, with code that misbehaves
```

`studio-evidence.mjs` drives the Studio the way a person does (open the first screen, switch sample apps, edit on the canvas, enter a key, run cases) and each check is named after what a person was promised; a failing check names the promise. CI runs it in Chromium and Firefox (`.github/workflows/studio-e2e.yml`); WebKit is run by hand on a Mac. It rewrites screenshots under `docs/platform/evidence/`; discard them with `git checkout -- docs/platform/evidence` unless you mean to update them. `a11y-check.mjs` installs `axe-core` into a temporary folder on first use and changes nothing in `package.json`.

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
| `check-memory-core-sync.mjs` | `spec/memory-core.json` generated files are fresh and the TS contract test passes |
| `check-lexical-gates.mjs` / `lexical-gate-scan.mjs` | Scans shipped source for natural-language regex/keyword decisions not registered in `lexical-gates.json` |
| `check-model-defaults.mjs` | Per-provider default model ids live only in `packages/runtime/src/model-defaults.ts` |
| `check-cli-version-sync.mjs` | `packages/aielia/src/version.ts` matches `packages/aielia/package.json` |
| `check-security-docs.mjs` | `SECURITY.md` and `docs/threat-model.md` exist and the boundaries they name still exist in code |
| `check-comparison-claims.mjs` | Factual claims on the comparison page and README still match the code |
| `check-frozen-python.mjs` | No new Python file appears under `adapter/` (the Python server is frozen; the list is `frozen-python.json`) |
| `check-test-ledger.mjs` | A test listed in `test-ledger.json` is not gone before its replacement or retirement is recorded |
| `eslint-layers.mjs` | The dependency direction between packages (used by `npm run lint`) |
| `gen-part-catalogue.mjs` | Writes `docs/app-from-parts/parts.md` from `packages/nodes/parts.json` (`--check` verifies it) |
| `gen-write-ops.mjs` | Writes Write's article-operation table from its design file (`--check` verifies it) |
| `gen-aielia-coverage.mjs` | Coverage table of the Aielia apps: which modules are shared parts |
| `gen-stats.mjs` | Regenerates `docs/stats.md` and the counts quoted in the READMEs and docs (`--check` verifies it is current; this is what CI runs) |
| `generate-aielia-manifest.mjs` | Builds the `aielia-latest.json` update manifest (run by the publish workflow) |
| `harness-conformance/` | Runs the TypeScript harness over shared fixtures and compares it with the frozen goldens of the deleted Python harness (`check-goldens.mjs`, known discrepancies in `known-discrepancies*.json`) |

---

## Test configuration

The adapter test suite is configured in `adapter/tests/conftest.py`:

- Uses an **in-memory SQLite database** (not Postgres) — no Docker or running DB needed
- Sets `TESTING=true` which disables Redis checks, skips real Langfuse SDK calls, and uses per-call unique rate-limit keys
- Provides `client` (async HTTPX test client), `auth_headers`, and `db_engine` fixtures shared across all test files
