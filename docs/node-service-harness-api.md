# Node service: harness canvas node API

The node service (`packages/node-service`) runs the thirteen harness canvas nodes (`gather_evidence` to
`process_concept`) and the harness action gate for compiled flows, in TypeScript, on a per-run state that it keeps itself.
This is the contract that the compiler's `harnessNodes: 'service'` (the only mode; `POST /compile` takes `harness_nodes`) and its
Python client (`packages/compiler/python/buildaharness_harness_client.py`) are written against. The behaviour of each node is
that of the Python implementation that was deleted on 2026-12-10 (the "Python" in this page names that implementation);
116 cases captured from running it are replayed through this API (`src/harness-differential.test.ts`).

Protocol version: **1** (the same as `POST /v1/run`). Everything is JSON over HTTP.

## Running it

```bash
# one machine
NODE_SERVICE_SECRET=<16 characters or more> node packages/node-service/dist/service.mjs serve --port 8790 \
  [--data dir] [--probe-tools]

# Docker Compose (started by a plain `docker compose up`)
./scripts/setup-env.sh                                   # writes NODE_SERVICE_SECRET and NODE_SERVICE_URL into .env
docker compose up node-service                           # http://node-service:8790 on the compose network
```

- **Where it listens.** On loopback unless `--host` and `--allow-remote` are given. The compose service listens on all
  interfaces *inside* the container (needed for the published port and for the compose network) and publishes only
  `127.0.0.1:8790`; no other host can reach it.
- **Auth.** Every request, including `GET /v1/health`, needs `Authorization: Bearer <NODE_SERVICE_SECRET>`; anything else
  is `401 unauthorised` and says nothing more. The secret is compared in constant time. There is no other mechanism.
- **State.** Files under the data directory (`/data` in the container, the `node_service_data` volume):
  `runs/<sha256 of run id>.json` per run, `experience/store.json` (the shared experience store; not used with
  `NODE_SERVICE_EXPERIENCE_STORE=postgres`, see below), plus what `POST /v1/run`
  already keeps (`nodes/`, `approvals/`). Writes are atomic (temp file, then rename); files are readable by the service's
  user only.
- **Model client** (`integration_mode: infer_beliefs` of `update_world_model`): set `NODE_SERVICE_MODEL_URL` (an
  OpenAI-compatible base URL, e.g. LiteLLM's `http://litellm:4000`) and `NODE_SERVICE_MODEL_KEY`. In compose the URL is
  the repo's LiteLLM proxy and the key is `LITELLM_MASTER_KEY` (the key the adapter's own model calls use), unless
  `NODE_SERVICE_MODEL_URL` / `NODE_SERVICE_MODEL_KEY` are set in `.env`. The prompt is one user
  message, temperature 0, the model is the request's `model`. **Without a model client no beliefs are inferred**, which is
  what Python does when its model call fails (the error is swallowed). A model error does the same. In code:
  `createNodeService({ harness: { complete } })`.
- **Tool probe** (`evidence_store_node`'s tool manifest, Python's `shutil.which`): by default **no tool is found**.
  `--probe-tools` (the container passes it) looks tools up on the service's `PATH`; in code `harness: { probeTool }`.
- Limits: a request body is at most 1,000,000 bytes (as for `POST /v1/run`); the flow slice and the flow-state update are
  each at most 700,000 bytes of JSON (`harness: { maxFlowBytes }`).

## Replies

Success is `200` with `"status": "ok"`. Every failure is

```json
{ "status": "error", "code": "<code>", "message": "<text>" }
```

| HTTP | code | meaning |
|---|---|---|
| 400 | `bad_request` | not JSON, not an object, unknown field, wrong type, bad run id |
| 400 | `protocol` | `protocol` is missing or not 1 |
| 400 | `unknown_node_type` | `node_type` is not one of the thirteen |
| 400 | `bad_state` | an imported run is not a valid serialized run (names the structure) |
| 400 | `no_experience_store` | `experience_store: "shared"` asked of a service built without one |
| 404 | `not_found` | also: `experience/refresh`, `experience/promote` and `experience/query` asked of a service whose store is the file store |
| 401 | `unauthorised` | missing or wrong secret |
| 404 | `unknown_run` / `not_found` | no such run (GET only) / no such route |
| 405 | `method` | wrong HTTP method for the route |
| 409 | `run_exists` | import over an existing run without `replace` |
| 413 | `too_large` | body over 1,000,000 bytes |
| 413 | `flow_too_large` | the `flow` slice is over the limit; the run is untouched |
| 413 | `update_too_large` | the node's `flow_state_update` is over the limit; the run is rolled back |
| 422 | `node_failed` | the node raised (where the Python code raises); the run is rolled back; `message` is `Name: text` |
| 500 | `failed` | anything unexpected |

A client treats **every non-200 as a failed run** (the Python client already raises on each transport error; nothing falls
back). A service that cannot be reached fails the run too.

## Run identity and lifecycle

A **run** is the harness state of one flow run, named by `run_id` (1 to 128 characters of `A-Z a-z 0-9 . _ : @ -`). Use the
same id for every call of a run **and across a resume**; a fresh uuid per process would start an empty state. The state
holds the 13 `HarnessRunState` structures (world model, evidence store, hypothesis set, diagnostics, control state, task
graph, strategy state, failure diagnostics, memory state, belief graph, caller state, output contract, experience store) and
the four slots the generated code reaches by attribute: `tool_manifest`, `pending_reviewer_verdict`, `process_concept_id`
and the attached experience store.

- **Creation.** A run is created on its first call (any node call, gate call or `POST /v1/harness/runs`), seeded as Python's
  `build_harness_run_state` does. Creation options (`experience_store`, `checkpointed`) apply only to that first call and
  are ignored afterwards.
- **Persistence.** The run is written before every successful reply. A restart of the service loses nothing. A call that
  fails (`node_failed`, `update_too_large`, any non-200 after the run was found) leaves the run exactly as it was before the
  call.
- **Ordering.** Calls on **one run are served one at a time, in arrival order**; calls on different runs run side by side.
  Parallel branches of a flow may share a run id safely; which branch's call comes first is the client's order of sending.
- **Retention.** The newest 1000 runs are kept (`harness: { maxRuns }`; the service reads `NODE_SERVICE_RUN_LIMIT`, a whole
  number of 1 or more, and refuses to start on anything else), oldest by last write removed first. A run created
  with `checkpointed: true` is never removed to make room (Python's rule: a checkpointed flow may be resumed at any time).
  `DELETE` removes one. A call on a run that was removed starts a new empty run: a client that resumes after retention
  has dropped its run gets Python's behaviour for a fresh run, not an error.
- **Experience store.** `experience_store: "none"` (default) attaches nothing, as Python's run state has none: the
  `experience_store_node` reports `loaded: false`. `"shared"` attaches the service's file-backed store
  (`experience/store.json`), the same one for all runs, so what is learned outlives runs and restarts. The run records only
  a pointer (`{"kind": "shared"}`). Note: `experience_store_node` is a copy of Python's `warm_start(...)` call, which raises
  when the store holds class priors or strategy weights (it passes no failure diagnostics and no decay budget). It does the
  same here (`node_failed`); an empty shared store works.
- **Experience store in Postgres.** `NODE_SERVICE_EXPERIENCE_STORE=postgres` plus `DATABASE_URL` (compose:
  `NODE_SERVICE_DATABASE_URL`) makes `"shared"` the Postgres experience tables of Alembic migrations 0011 and 0012
  (`experience_entries`, `experience_strategy_weights`), the rows Python's `ExperienceStore` reads and writes; a database
  filled by either side is read by the other. The default stays the file store; nothing changes unless this is set. The
  `pg` package is loaded only then (the container image has it). Shapes: strategy weights are the weight rows (`rate` =
  weight); decompositions, tool workflows, verification plans and recovery sequences are entries of the Python types;
  class priors and strategy evidence are entries of two types only this service reads (`CLASS_PRIOR`,
  `STRATEGY_EVIDENCE`); with no class prior, priors are derived from `FAILURE_PATTERN` entries as Python does. Full list of
  differences: `docs/service-mode-differences.md`, D13.
  **The promotion boundary of migration 0012 is kept.** A write (learning from a run, `setStrategyWeight` and the other
  setters) lands as an unpromoted candidate and is not read by any run, in this process or another, until it is promoted;
  reads come from a cache of the promoted rows that the service loads at start and again whenever a new run attaches the shared store. Learning therefore never changes the run
  that does it, and a service that only writes learns nothing for later runs until an operator promotes. Three routes serve
  the operator, present only with this store (otherwise `404 not_found`):
  - `POST /v1/harness/experience/refresh` `{protocol}` reads the promoted rows again (another process may have promoted
    some) and answers `{status: "ok", refreshed: bool}`; `false` means the database could not be read.
  - `POST /v1/harness/experience/promote` `{protocol, entries?: bool, entry_type?: string, weights?: "all" | "pipeline" |
    "none", min_sample_size?: number, min_success_rate?: number}` promotes every pending entry (`entries: true`, or those of
    one `entry_type`) and/or pending strategy weights (`"all"`, or `"pipeline"`: Python's offline evaluation, a candidate
    needs `min_sample_size` attempts, default 5, and a rate of at least `min_success_rate`, default 0.5), then refreshes.
    Answers `entries_promoted`, `weights_promoted` and, for `"pipeline"`, `weights_evaluated` (key, rate, sample size,
    verdict). Nothing calls it automatically.
  - `POST /v1/harness/experience/query` `{protocol, entry_type: string, task_class?: string, limit?: 1..1000}` is Python's
    `query_by_type`: the promoted entries of one type (`DECOMPOSITION`, `TOOL_WORKFLOW`, `VERIFICATION_PLAN`,
    `RECOVERY_SEQUENCE`, `FAILURE_PATTERN`, ...), of one task class when given, newest first, `limit` default 10, read from
    the database at the call. Answers `{status: "ok", entries: [{id, entry_type, failure_class, task_class, payload, run_id,
    created_at}]}`; an unreadable database gives `[]`.
  Strategy weights follow Python's counting: each recovery attempt a run learns from adds one attempt to its row and the
  stored rate is successes over attempts. `weights: "all"` promotes every pending weight row.
  A database that cannot be read at start (or later) leaves the store unavailable, as Python's `available` is false: the
  run reports `loaded: false`, writes are dropped, and the service logs a line; it does not stop. Run one service only:
  writes of two services are not ordered against each other.

### `POST /v1/harness/runs`

Creates a run, or imports one.

```json
{ "protocol": 1, "run_id": "r1",
  "experience_store": "none" | "shared",       // optional
  "checkpointed": false,                        // optional
  "run": { ...serialized run... },              // optional: import this state
  "replace": false }                            // optional: allow the import to overwrite
```

Reply `{ "status": "ok", "run_id": "r1", "created": true }`. Without `run` it is idempotent (`created: false` if the run
exists). With `run` on an existing run and no `replace`: `409 run_exists`. `run.run_id` must equal `run_id`. Import is how a
client moves a run between services, or restores one it exported.

### `GET /v1/harness/runs/<run_id>`

`{ "status": "ok", "run": {...serialized run...}, "checkpointed": false }`, or `404 unknown_run`. Read-only.

### `DELETE /v1/harness/runs/<run_id>`

`{ "status": "ok", "run_id": "r1", "deleted": true }` (`false` if there was none; not an error).

### The serialized run

```json
{ "format": 1, "run_id": "r1",
  "state": { "worldModel": {}, "evidenceStore": {}, "strategyState": {}, ... },   // the 13 structures, keys of HarnessRunState.toJSON()
  "tool_manifest": { "entries": { "<tool>": { "tool_name": "", "available": true, "fallback_tool": null } } } | null,
  "pending_reviewer_verdict": {} | null,
  "process_concept_id": "" | null,
  "experience_store": null | { "kind": "shared" } | { "kind": "unavailable" } | { "kind": "inline", "data": {} } }
```

On import every key of `state` is optional (a missing structure is the fresh one). Strategy names in `strategyState` may be
any string (a recovery node's `strategy_order_override` names its own); every other structure is checked and an invalid one is
`400 bad_state` naming it. Clients should treat the contents of `state` as opaque: read the flow state from node replies, not
from here. The format is in TypeScript as `serializeCanvasRun` / `deserializeCanvasRun` (`@buildaharness/harness`).

## `POST /v1/harness/node`

Runs one canvas node on a run.

```json
{ "protocol": 1,
  "run_id": "r1",
  "node_type": "update_world_model",
  "config": { },                       // the node's config as the compiler emits it (default {})
  "flow": { },                         // the flow-state slice the node reads (default {})
  "input_key": "input",                // harness_meta.input_key (default "input")
  "appends_observations": true,        // does the flow state append `observations` itself (LangGraph's reducer)? default true
  "model": "gpt-4o-mini",              // model of an infer_beliefs call (default "gpt-4o-mini")
  "gate_node_id": "call_model",        // optional: run the action gate first, see Halt
  "trace_id": "0af7651916cd43dd...",   // optional: the flow's Langfuse trace (see "Langfuse" below)
  "parent_observation_id": "b7ad6b...", // optional: the observation inside that trace
  "experience_store": "none", "checkpointed": false }   // optional, first call of a run only
```

`node_type` is one of `gather_evidence`, `apply_tool_reliability`, `update_world_model`, `world_model`, `hypothesis_set`,
`control_state`, `task_graph_node`, `verification_gate`, `recovery_node`, `evidence_store_node`, `experience_store_node`,
`reviewer_pass`, `process_concept`. `config` keys are those of the nodes (`source_tool`, `evidence_type`,
`reliability_override`, `apply_to`, `integration_mode`, `reliability_threshold`, `max_beliefs_shown`, `max_hypotheses_shown`,
`enabled_layers`, `strategy_order_override`, `result_key`, `concept_id`, `read_only`); unknown keys are ignored, as in Python.

**The flow slice.** Send only what the node reads: `tool_output` and the value at `input_key` (gather_evidence), `result` and
the value at `config.result_key` (verification_gate), `world_model_state` and `observations` (update_world_model; the
world-model snapshot seeds an empty run on turn 2 and later), `verification_result` (recovery_node). Other keys are accepted
and ignored. The slice may be at most 700,000 bytes: `world_model_state` is sent back and forth, so it grows with the
conversation; a client measures it (`sizes`, below) and treats `413` as a failed run.

Reply:

```json
{ "status": "ok", "run_id": "r1", "node_type": "update_world_model", "created": false,
  "halt": null,
  "flow_state_update": { "world_model_state": {}, "observations": [] },
  "locals": { },
  "warnings": [ ],
  "sizes": { "flow_bytes": 120, "update_bytes": 940 } }
```

- `flow_state_update`: what the node adds to the flow state, as the generated code would have returned from its function
  (`{}` when `config.read_only` is true or the node writes nothing). The client merges it into its flow state.
  `update_world_model` returns `world_model_state` and `observations` (only the new ones when `appends_observations` is true,
  the whole list otherwise); `control_state` returns `control_state`; `verification_gate` returns `verification_result`;
  `recovery_node` returns `loop_break_hint` and, at the recovery cap, `recovery_cap_reached` and a `verification_result`.
- `locals`: the values the node's code leaves in its Python scope (`wm_snapshot`, `hypothesis_result`, `control_state`,
  `task_graph_result`, `verify_result`, `warm_start_result`, `reviewer_result`), JSON-shaped. They are not part of the flow
  state; a client uses them only where the generated code reads them afterwards (e.g. `verify_result`).
- `warnings`: what Python would have logged with `logging.warning` (a `process_concept` naming an unregistered concept).
- `created`: whether this call made the run.
- `sizes`: bytes of JSON of the received slice and of `flow_state_update`.

Instants and ids (`freshness`, evidence `id`, belief `id`) are made by the service and differ between runs; float values are
as the Python code computes them (the proofs compare to 9 places).

## Halt

`halt` is `null` unless the action gate refused. The gate is the one the generated code calls first in a node that acts, in
a flow that has a `control_state` node: while the run's control state is BLOCKED (permission DENY, or HUMAN_REQUIRED escalation),
nothing is done. It is asked in two ways, and both give the same answer:

- `POST /v1/harness/node` with `gate_node_id`: the gate runs **before** the node. On a halt the node is **not** run: the
  reply is `200` with `halt` set, `flow_state_update: {}`, `locals: {}`; the run is unchanged except that a stale control
  state may have been resolved again from the run's own diagnostics (as Python does).
- `POST /v1/harness/action-gate` (the usual call: the acting node is the client's own, not a canvas node):

```json
{ "protocol": 1, "run_id": "r1", "node_id": "call_model" }
→ { "status": "ok", "run_id": "r1", "created": false, "halt": null }
```

`halt`, when set:

```json
{ "reason": "blocked_state",
  "missing_info": ["human clarification required"],          // or ["<recovery_action_class> (<dimension>)", ...] from the block mask
  "current_task_summary": "node 'call_model' was not run: the control state is BLOCKED" }
```

A halt is a **200**, not an error. The client turns it into what Python raises: `EscalationHalt(SurfaceBlocker(
reason=halt.reason, missing_info=halt.missing_info, current_task_summary=halt.current_task_summary))`, and does not run its own
node. (`buildaharness_harness_client` does this: it raises its own `EscalationHalt` and `SurfaceBlocker`, or the ones of the `harness` package when that is importable.)

## `POST /v1/harness/process`

The process helpers of `harness/process_tools.py` on a run's task graph (the one a `process_concept` node seeds).

```json
{ "protocol": 1, "run_id": "r1", "function": "load_process", "concept_id": "code_review" }
```

| `function` | other fields | `result` |
|---|---|---|
| `list_processes` | none (no `run_id` needed) | `[{id, name, description, step_count}]`, sorted by id (the four bundled concepts) |
| `load_process` | `concept_id` | `{concept_id, seeded_steps, first_step}`; seeds the graph once, loading again changes nothing |
| `get_current_step` | none | `{id, description, risk_level, expected_tools, success_criteria}` or `null` |
| `complete_step` | `step_id` | `{completed, next_step}`; marks only that task COMPLETE |

Reply `200 {status: "ok", run_id, created, function, result}`. Errors: `404 unknown_concept` (Python's
`ProcessConceptNotFoundError`), `422 bad_step` (Python's `ValueError`: the step does not exist or is already COMPLETE; the
message is Python's), `400 unknown_function` / `bad_request`. A failed call leaves the run as it was. The run is made if it
is not there (as `harness_state(run_id)` makes one); `experience_store` and `checkpointed` are accepted as on `/node`.
The fixture `packages/node-service/fixtures/process-helpers.cases.json` was captured from the Python functions and is run
against both the TypeScript functions and this endpoint.

## `GET /v1/health`

`{ "status": "ok", "protocol": 1, "store": { "writable": true } }`, with the secret. This is the container's health check.
Each call writes and removes one small file under the data directory. If that fails (disk full, read-only volume, wrong
owner) the reply is **503** `{ "status": "degraded", "protocol": 1, "store": { "writable": false, "reason": "<errno code>" } }`,
so the container is reported unhealthy.

## Langfuse: the service's model call is a generation of the flow's trace

`update_world_model` with `infer_beliefs` is the only node that calls a model. The service calls LiteLLM, and LiteLLM's own
Langfuse callback records the call as a **generation** (cost, tokens, latency). The optional request fields `trace_id` and
`parent_observation_id` (same character set as a run id; both optional, a request without them behaves as before; a
malformed one is `400 bad_request`) tell the service which trace the call belongs to. The service then sends LiteLLM
request metadata: `existing_trace_id` (the trace), `parent_observation_id` (when given), `generation_name`
(`harness:<node type>`) and `harness_run_id`. With a trace id the generation is nested in the flow's trace; without one it
is a top-level generation named `harness:<node type>`. The client (`buildaharness_harness_client`) sends the fields when
it has a trace: the live Langfuse context of the calling code, else the trace the host gave it with `use_trace` (the web
adapter does, from the job's trace); it sends nothing, and never fails, when there is none.

## Operating it

- **Request log.** One JSON line on stdout per `POST /v1/harness/node`:
  `{"event":"harness_node","run_id":...,"node_type":...,"outcome":"ok|halt|error","status":200,"duration_ms":12,"model":"<name>"|null,"trace_id":"<id>"|null}`.
  `model` is the model name when the node asked the model client (belief inference), `null` when it did not. No secret,
  input or flow state is logged. The line is the service's own record of a call; the model call itself is a Langfuse
  generation recorded by LiteLLM (see "Langfuse" above, and D9 in `docs/service-mode-differences.md`).
- **Request timeout.** `NODE_SERVICE_REQUEST_TIMEOUT_MS` (default 120000; 0 = none). A request still running after it is
  answered `504 timeout`; the work it started is **not cancelled** (a run file may still be written afterwards), so a
  client that gets a 504 should read the run before assuming what happened. A request body that arrives slower than the
  limit is dropped by the HTTP server.
- **Shutdown.** On SIGTERM or SIGINT the service stops taking connections, waits up to `NODE_SERVICE_SHUTDOWN_GRACE_MS`
  (default 15000) for the calls in progress (each writes its run file before it replies, so nothing is half written), then
  exits 0. Compose gives it `stop_grace_period: 30s`. A kill -9 loses at most the call in progress: files are written
  atomically.
- **One process only.** Calls on one run are ordered by a queue **in the service's memory**, and recent runs are cached in
  memory (64). Two service processes on the same data directory would not see each other's queues or caches: two calls on
  one run could interleave (a lost update), and a stale cached run could be served. Run exactly one replica; the adapter
  may have any number of workers (each call carries the run id and is ordered by the service). `POST /v1/run` nodes with
  storage have the same single-process rule.

## What a client needs to do (`buildaharness_harness_client` does all of it)

1. One `run_id` per flow run, stable across resume (LangGraph: keep it in the flow state; CrewAI and MAF: `HARNESS_RUN_ID`
   or the id the host passes). Send `experience_store` and `checkpointed` on the first call.
2. For each harness node: build `flow` from the keys the node reads (above), call `/v1/harness/node`, merge
   `flow_state_update` into the flow state, keep `locals.verify_result` etc. if later code reads them. For a gated node call
   `/v1/harness/action-gate` first and raise on `halt`.
3. Raise on any non-200, on a transport error, and on an unreadable reply.
4. The process helpers (`list_processes`, `load_process`, `get_current_step`, `complete_step`) are served at
   `POST /v1/harness/process` (below), and the run's state is read with `GET /v1/harness/runs/<id>` (`harness_state` is that,
   a read-only snapshot). `harness.start` and the in-process loop are not served. `process_concept` is served (it loads the
   concept into the run's task graph).

## Known differences from the Python text

- Layer `detail` strings of `verify_result` differ in wording (the TypeScript verifier's); statuses are equal. The proofs
  compare statuses only.
- Two Python behaviours are copied exactly, not fixed: `experience_store_node` raising on a non-empty store (above), and
  `apply_tool_reliability` leaving `verification_health` alone because a run's diagnostics is an object, not a dict.
