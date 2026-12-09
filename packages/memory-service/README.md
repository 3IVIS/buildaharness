# @buildaharness/memory-service

The `/memory/*` REST service (docs/api.md, "Agent memory") written in TypeScript over the shared fact-memory parts of
`@buildaharness/runtime` (`FactMemoryService`, `KeyValueFactRepository`, `FactTransaction`, the gate, routing, supersession, audit, undo and render
parts). It exists so the Python router `adapter/memory_api.py` and its twin `adapter/harness/agent_memory/*` can later be replaced by a thin
authenticating proxy. The Python router forwards to it by default (`MEMORY_BACKEND=auto` since 2026-12-09: the service when `MEMORY_SERVICE_URL` and `MEMORY_SERVICE_KEY` are set and it answers, else Python; see below). Nothing in Python has been removed: that waits for the `memory-ts-only` CI job and a deletion PR.

Shared, not app code: any app that wants a memory REST surface mounts `createMemoryApp()` with its own authorizer and store.

## Use

```ts
import { createMemoryApp, FileMemoryStore, sharedSecretAuthorizer } from '@buildaharness/memory-service'

const app = createMemoryApp({
  store: new FileMemoryStore('./memory-data'),          // or InMemoryMemoryStore, or a Postgres store
  authorize: sharedSecretAuthorizer({ secret: process.env.MEMORY_SERVICE_KEY! }),
})
// app.fetch(request) is a standard fetch handler: serve it with @hono/node-server, a Worker, or call it directly in a test.
```

`npm run build -w packages/memory-service` bundles a runnable server (`dist/server.mjs`; `MEMORY_STORE=file|memory|postgres`,
`MEMORY_SERVICE_KEY`, `MEMORY_DATA_DIR`, `DATABASE_URL`, `PORT`, `HOST`). Bind it to loopback or a private network: it trusts whoever knows the key.

### Ports

| Port | What | Provided here |
|---|---|---|
| `authorize(request) => { userId } \| null` | Who is calling. `userId` is the **whole memory owner key** (the Python router builds `<org_id>:<user_id>`). `null` is a 401. Runs first on every request. | `sharedSecretAuthorizer` (a secret header plus an owner header, for a deployment behind the Python proxy); the case runner supplies a test authorizer |
| `store: MemoryStore` | Lists and state objects per owner under the contract keys, `transaction(owner, task)` serialising an owner's writers | `InMemoryMemoryStore`, `FileMemoryStore`, `PgMemoryStore` |
| `env` | Where `AUDIT_MEMORY_WRITE_GATE`, `AUDIT_MEMORY_AUDIT_LOG` and `AGENT_MEMORY_WRITE_MODE` are read, on every request (default `process.env`) | |
| `clock`, `budgetChars` | ISO-8601 time source; character budget of the rendered block (default 4000, the contract's) | |

Authentication stays in Python (JWT, org membership). The service never sees a token.

### Stores

`MemoryStore` has the shape of the Python `MemoryStore` protocol. A key is a **list** when it is `memory:audit` or starts with `facts:`, otherwise a
**state** object (the off switch, the consolidation watermark); "absent" (`null`) and "empty" (`[]`) differ, which undo relies on.

- `InMemoryMemoryStore`: a map per owner, snapshot-and-restore transactions.
- `FileMemoryStore(dir)`: one JSON file per owner (`<base64url(owner)>.json`), written atomically, loaded lazily. One process owns the directory.
- `PgMemoryStore`: the three tables of Alembic migration 0013 (`agent_memory_facts`, `agent_memory_audit`, `agent_memory_state`), the same rows,
  sentinel rows and per-owner lock row (`SELECT ... FOR UPDATE` in one database transaction) as the Python `SqlMemoryStore`, so a database written
  by either is read by the other. **`pg` is an optional peer dependency** (it is in no root dependency list): `createPgMemoryStore({ connectionString })`
  imports it lazily and says so if it is missing; `createPgMemoryStore({ pool })` takes a pool you already have and needs nothing. The schema stays
  under Alembic; `ensureSchema()` is for tests and local runs.

## The proof: one case file, two routers

`spec/memory-rest-cases.json` specifies the HTTP contract as data: for each case a fresh store, environment flags, and a list of requests (actor,
method, path, query, body) with the expected status and a body matcher tree. Its `format` section describes the matchers and expansions.

| Runner | Runs the file against | How |
|---|---|---|
| `adapter/tests/test_memory_rest_cases.py` | the FastAPI app (`memory_api.py`), real registration and JWTs, in-memory SQLite | `TESTING=true JWT_SECRET=... DATABASE_URL=sqlite+aiosqlite:///:memory: PYTHONPATH=adapter pytest adapter/tests/test_memory_rest_cases.py` |
| `src/rest-cases.test.ts` | this service's Hono app, `app.fetch` called directly (no network), on the in-memory and the file store | `npm test -w packages/memory-service` |

A case passing in both is a replaced behaviour. `runner_interface` in the file names the one thing a runner needs: a `CaseDriver` (start a fresh service
with env flags, send a request as an actor).

### Data compatibility

`golden/python-written.json` and `golden/ts-written.json` hold what each language stored after the same scripted history (constant clock, write gate and
audit log on): they are byte-for-byte the same data. `src/golden.test.ts` and `store-contract.ts` (every store, Postgres included when enabled) check
that this service writes the golden bytes and reads the Python file; `test_memory_rest_cases.py` does the reverse, also through the Python SQL layout.
`UPDATE_GOLDEN=1` rewrites a language's own file.

### Differences from the Python router

The `divergence_*` cases pin each one with one expectation per runner. Everything else in the file passes on both.

1. A **cross-turn writer** (`digest`, `reviewer`, `consolidation`) adding a **keyed** fact supersedes the live fact with the same key (shared part);
   Python appends it beside it.
2. A **whitespace-only `key`** is dropped (shared part); Python stores it.
3. A keyed candidate that lands in **session** memory only does not retire the live durable fact (shared part); Python retires it.
4. Not in the file: a trailing slash (`/memory/facts/`) is a 404 here and a 307 redirect in FastAPI; the 422 `detail` of a malformed body follows the FastAPI
   shape (`[{ loc, msg, type }]`) but the `msg` wording is not identical; HTTP 401 for a missing token (Python answers 401 or 403 depending on the scheme).

### Postgres tests

`store.test.ts` runs the whole store contract (ten tests per store, including rollback, a 15-writer race and the golden replay) against Postgres only
when `DATABASE_URL` starts with `postgres://` or `postgresql://` and `pg` is installed (`npm i --no-save pg`); otherwise those tests are reported as
skipped. They create the three tables with `IF NOT EXISTS` and clean up the owners they use.

## Running it against Postgres

The Postgres store tests (the `MemoryStore` contract: rollback, 15 racing writers, golden bytes) and the REST case file on Postgres run when
`DATABASE_URL` points at a Postgres database; otherwise they are reported as skipped. `pg` is a **dev** dependency here (for these tests) and an
optional peer dependency for consumers. CI runs them in the `memory-service-package` job with a `postgres:16-alpine` service container
(`MEMORY_POSTGRES_REQUIRED=1` turns a missing database into a failure). Locally:

```bash
docker run -d --name memsvc-pg -e POSTGRES_PASSWORD=pw -e POSTGRES_DB=memory -p 127.0.0.1:55432:5432 postgres:16-alpine
DATABASE_URL=postgresql://postgres:pw@127.0.0.1:55432/memory npm test -w packages/memory-service   # tests create the tables and empty them
docker rm -f memsvc-pg
```

The tests run one file at a time (they share the database) and empty the three memory tables before each REST case: use a scratch database.

## Behind the Python router (the proxy)

`adapter/memory_api.py` forwards to this service when `MEMORY_BACKEND=auto` (the default, with the key and URL set) or `ts`: see "Backend switch" in `docs/api.md`. Start the
service with `MEMORY_SERVICE_KEY` (the same value the adapter has) and `MEMORY_STORE=postgres` + `DATABASE_URL` (the adapter's database; the tables
come from Alembic migration 0013). In Docker: a plain `docker compose up` starts it; `./scripts/setup-env.sh` writes `MEMORY_SERVICE_KEY` and `MEMORY_SERVICE_URL` into `.env`
(`Dockerfile.memory-service`; no port is published). The proof of the proxy path is `adapter/tests/test_memory_proxy.py` (proxy mechanics, and all
cases of the REST file through the Python app, with the TypeScript answer where the file records a divergence) and
`adapter/tests/test_memory_proxy_api.py` (every test of `test_memory_api.py` through the proxy); both start `dist/server.mjs` in a subprocess and are
skipped when node or the build is missing (`MEMORY_PROXY_REQUIRED=1`, set in the CI job `memory-proxy`, makes that a failure).
The CI job `memory-ts-only` runs the same two files with `MEMORY_BACKEND=ts` while `harness.agent_memory` cannot be imported (`MEMORY_TWIN_BLOCKED=1`, `adapter/tests/memory_twin_blocker.py`); `adapter/tests/test_memory_twin_blocked.py` proves the cut.
