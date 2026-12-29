# Deployment

## Docker Compose (local / single-host)

```bash
./scripts/setup-env.sh      # first run: creates .env, generates secrets, writes .env.local
docker compose up
```

(Or `cp .env.example .env` and fill every `REPLACE_*` value by hand; `bash scripts/check-env.sh` verifies the result. If the mastra-runner image build fails on a missing `package-lock.json`, run `cd mastra-runner && npm install` once.)

Compose starts thirteen long-running services: these eleven (canvas, adapter, mastra-runner, postgres, redis, litellm, qdrant, clickhouse, minio, langfuse, langfuse-worker) and the node service and the memory service (below), plus a one-shot `minio-init` that creates the Langfuse bucket. (MinIO's own images left Docker Hub; the compose file uses the frozen `bitnamilegacy/minio` image, fine for the dev credentials it carries, not for exposure.) After pulling a change to `Dockerfile.canvas`, run `docker compose up -d --build -V canvas` once: an old anonymous `node_modules` volume otherwise hides the new dependencies. Langfuse initialises its own database schema on first boot. The adapter runs `alembic upgrade head` before uvicorn starts.

### The node service (starts with `docker compose up`)

```bash
./scripts/setup-env.sh      # writes NODE_SERVICE_SECRET and NODE_SERVICE_URL into .env when they are missing
docker compose up           # includes node-service
```

`node-service` (`Dockerfile.node-service`) is one more long-running service beside the eleven above: the TypeScript service that runs registered code nodes and the harness canvas nodes for compiled flows. It is reachable from the compose network as `http://node-service:8790` and from this machine on `127.0.0.1:8790` only. Every request needs `NODE_SERVICE_SECRET` as a bearer token (the health check sends it). The request and reply formats, errors, halt semantics and run lifecycle are in `docs/node-service-harness-api.md`.

**Where the harness nodes run.** For LangGraph, CrewAI and Microsoft Agent Framework flows, each harness canvas node runs in the node service; there is no other mode (local mode, which ran them in the adapter's own Python process, and its `HARNESS_NODES_MODE` variable were retired on 2026-12-10). `NODE_SERVICE_URL` and `NODE_SERVICE_SECRET` must be set in the adapter's environment (compose sets both; `setup-env.sh` writes them): a flow with harness nodes fails to compile without them, with a message that names both, and a flow without harness nodes is unaffected. The code `/compile` returns for such a flow imports `buildaharness_harness_client` (`packages/compiler/python/buildaharness_harness_client.py`: put it next to the file) and needs `NODE_SERVICE_URL` and `NODE_SERVICE_SECRET` when it runs; the response says so in a warning. `"harness_nodes": "service"` in a `POST /run` or `POST /compile` body is accepted (it means the same as leaving it out); `"local"` is refused with a message that says it was retired. A job paused before the change resumes in service mode. If the service is configured but down or refusing, a run fails at its first harness node, and the error names `NODE_SERVICE_URL` (nothing falls back silently: D10 in `docs/service-mode-differences.md`). The Helm chart deploys it too (see the Helm section). What differed from the retired local mode is listed in `docs/service-mode-differences.md` (kept as history).

**Belief inference and tracing.** `update_world_model` with `integration_mode: infer_beliefs` asks a model from inside the node service: `NODE_SERVICE_MODEL_URL` (default the repo's LiteLLM, `http://litellm:4000`) with `NODE_SERVICE_MODEL_KEY` (default `LITELLM_MASTER_KEY`, the key the adapter uses for its own model calls). The call is a LiteLLM request, and LiteLLM's Langfuse callback (`adapter/litellm_config.yaml`) records it as a generation; the node request carries the flow's Langfuse trace id when there is one, so the generation is nested in the flow's trace (otherwise it is a top-level generation named `harness:update_world_model`). The node service writes one JSON line per harness node call to its log (run id, node type, outcome, duration, model name or `null`): `docker compose logs node-service`.

**Data, backup, retention.** Run state, approvals and (by default) the shared experience store are files in the `node_service_data` volume (`/data`); with `NODE_SERVICE_EXPERIENCE_STORE=postgres` the shared experience store is instead the tables `experience_entries` and `experience_strategy_weights` of the adapter's Postgres (back it up with the database; learning lands as candidates until an operator promotes them with `POST /v1/harness/experience/promote`, and `experience/query` reads one task class's promoted entries). Keep that volume on persistent storage and back it up as you do Postgres: stop the container (`docker compose stop node-service`) or copy while it is idle, then archive the volume, e.g. `docker run --rm -v buildaharness_node_service_data:/data -v "$PWD":/backup busybox tar czf /backup/node-service-data.tgz -C /data .` (the volume name is prefixed by the compose project name). Files are written atomically, so a copy of a running service is consistent per file but not across files. Losing the volume loses paused LangGraph flows' harness runs (they then continue on a fresh empty run) and, with the default file store, the shared experience store, not the flows. **Experience store in Postgres (optional).** `NODE_SERVICE_EXPERIENCE_STORE=postgres` with `NODE_SERVICE_DATABASE_URL=postgresql://...` keeps the shared experience store in the tables `experience_entries` and `experience_strategy_weights` (created by Alembic migrations 0011/0012, so run `alembic upgrade head` first; the service creates nothing), which are then covered by your Postgres backup instead of the volume. Writes there are unpromoted candidates that the harness's warm start does not read until you promote them (`POST /v1/harness/experience/promote`, or your own job on the same tables); `POST /v1/harness/experience/refresh` makes a running service read what another process promoted. Nothing promotes automatically. Switching the setting does not copy data between the file and the tables. Run one node-service container only, as above. Details: `docs/node-service-harness-api.md`, `docs/service-mode-differences.md` (D13). `NODE_SERVICE_RUN_LIMIT` (default 1000, a whole number of 1 or more) is how many harness runs are kept besides checkpointed ones; the oldest by last write are removed first, and a checkpointed run is never removed to make room. Set it above the number of flows you expect to be paused at once.

**Operating limits.** Compose gives the service `mem_limit: 512m`, `cpus: 1.0`, `restart: unless-stopped`, a 30 s stop grace period (SIGTERM finishes the calls in progress, then exits) and rotated logs; `NODE_SERVICE_REQUEST_TIMEOUT_MS` (default 120000) answers a longer request 504; `NODE_SERVICE_SHUTDOWN_GRACE_MS` (default 15000) bounds the wait on shutdown. The health check (`GET /v1/health`) is unhealthy (503) when the data volume takes no write. **Run exactly one node-service replica**: the order of calls on one run is kept by a queue in that process's memory, so two replicas on one volume could interleave calls on a run. Any number of adapter workers may share the one service (a run id is global; each call is ordered by the service), but the adapter's own memory of paused flows (`_lg_runtime_state`, `_maf_runtime_state`) is per process, as before. To rotate `NODE_SERVICE_SECRET`, change it in `.env` and recreate both containers (`docker compose up -d adapter node-service`); runs in flight at that moment fail at their next harness node.

### The memory service (starts with `docker compose up`)

```bash
./scripts/setup-env.sh      # writes MEMORY_SERVICE_KEY and MEMORY_SERVICE_URL into .env when they are missing
docker compose up           # includes memory-service
```

`memory-service` (`Dockerfile.memory-service`) is the TypeScript implementation of `/memory/*` (`packages/memory-service`). It uses the adapter's Postgres and the tables of Alembic migration `0013` (run by the adapter). No port is published; only the adapter talks to it, after authenticating the caller. It is the only implementation of `/memory/*`: the Python one was deleted on 2026-12-09, so `MEMORY_BACKEND` no longer exists; see `docs/api.md` for the behaviour and the three keyed-supersession differences the owner accepted that day.

**Upgrading an existing deployment.** Run `./scripts/setup-env.sh` (it keeps existing values and adds the missing ones: `MEMORY_SERVICE_KEY`, `MEMORY_SERVICE_URL`) and `docker compose up -d --build`. **Before 2026-12-09 a `.env` without `MEMORY_SERVICE_KEY` kept working through the Python router; it no longer does**: without the key the memory container prints that it is not started and every `/memory/*` request answers 503 (`memory service is not configured (MEMORY_SERVICE_KEY)`), with an ERROR line in the adapter log at start. The rest of the API is not affected. Without Docker, set `MEMORY_SERVICE_KEY` and `MEMORY_SERVICE_URL` in the adapter's environment and start the service (`node packages/memory-service/dist/server.mjs`, `MEMORY_STORE=postgres`, the same `DATABASE_URL` and `MEMORY_SERVICE_KEY`). Memories written by the Python implementation read unchanged: both used the same tables. Remove `MEMORY_BACKEND` from `.env` (it is ignored, with a warning in the adapter log).

**There is no rollback to a Python implementation.** The service answers or `/memory/*` fails visibly: 503 when the key is missing, 502 when the service is not running (the adapter's `depends_on` for it is `required: false`, so it never blocks the adapter's start). To go back to the Python behaviour you need an earlier release of the adapter (one that still contains `adapter/harness/agent_memory`); the data stays valid for it. Caveat found while proving the deletion: that Python store could not write to the Alembic-created Postgres tables (its insert of the `id` column fails against the `uuid` type; it was only ever tested on SQLite), so on Postgres the Python path never was a working write path; an older release is a read path there.

**What to watch.** The adapter log ERROR `MEMORY_SERVICE_KEY is not set` (503 on every memory request), 502s on `/memory/*` (the service is down or `MEMORY_SERVICE_URL` is wrong), and the service container's health (`docker compose ps memory-service`). The flags (`AUDIT_MEMORY_WRITE_GATE`, `AUDIT_MEMORY_AUDIT_LOG`, `AGENT_MEMORY_WRITE_MODE`) are read by the service: compose passes them to its container only.

### With real-time collaboration

```bash
docker compose -f docker-compose.yml -f docker-compose.collab.yml up
```

Adds one more service, `collab`: the y-websocket server on port 1234 (published on `127.0.0.1` only, with LevelDB persistence). It has no authentication of its own; see the header of `docker-compose.collab.yml` for the options. Set `VITE_COLLAB_SERVER_URL=ws://localhost:1234` in `.env.local`.

---

## Helm chart (Kubernetes / on-prem)

The Helm chart is at `deploy/helm/buildaharness/`. It deploys the adapter (2 replicas by default), canvas, mastra-runner, LiteLLM, Langfuse (web and worker), ClickHouse, the **node service** (`nodeService.enabled`, default true: one replica with a persistent volume of `nodeService.persistence.size`, 1Gi by default) and the **memory service** (`memoryService.enabled`, default true: one replica), and, through Bitnami sub-charts, Postgres and Redis. It does not deploy Qdrant or MinIO. The chart sets `NODE_SERVICE_URL`/`NODE_SERVICE_SECRET` and `MEMORY_SERVICE_URL`/`MEMORY_SERVICE_KEY` on the adapter itself, and `secrets.nodeServiceSecret` (16 characters or more) and `secrets.memoryServiceKey` are required while the matching service is enabled. The images (`ghcr.io/buildaharness/buildaharness-node-service`, `...-memory-service`) are built from `Dockerfile.node-service` and `Dockerfile.memory-service`; CI does not publish them yet, so push your own builds and set `nodeService.image.*` and `memoryService.image.*`. With a service disabled, a flow with harness nodes does not compile (node service) or every `/memory/*` request answers 503 (memory service). Optional settings of either service (for example `NODE_SERVICE_EXPERIENCE_STORE=postgres`) go in `nodeService.extraEnv` / `memoryService.extraEnv`. The chart's Ingress can expose the adapter, canvas and Langfuse (`ingress.adapter.host`, `ingress.canvas.host`, `ingress.langfuse.host`).

```bash
helm install buildaharness ./deploy/helm/buildaharness \
  --set secrets.jwtSecret=$(openssl rand -base64 32) \
  --set secrets.postgresPassword=$(openssl rand -base64 24) \
  --set secrets.redisPassword=$(openssl rand -base64 24) \
  --set secrets.litellmMasterKey=$(openssl rand -base64 32) \
  --set secrets.nodeServiceSecret=$(openssl rand -base64 32) \
  --set secrets.memoryServiceKey=$(openssl rand -base64 32) \
  --set secrets.langfuse.nextauthSecret=$(openssl rand -base64 32) \
  --set secrets.langfuse.salt=$(openssl rand -base64 32) \
  --set secrets.langfuse.encryptionKey=$(openssl rand -hex 32) \
  --set secrets.langfuse.adminPassword=$(openssl rand -base64 16) \
  --set secrets.clickhousePassword=$(openssl rand -hex 24) \
  --set llm.openaiApiKey=sk-... \
  --set ingress.enabled=true \
  --set ingress.adapter.host=adapter.your-domain.com
```

Post-install, `helm status buildaharness` prints the SSO setup guide from `templates/NOTES.txt`.

### External Postgres / Redis (RDS, ElastiCache)

```yaml
# values.yaml
postgres:
  enabled: false          # disable Bitnami sub-chart
externalPostgres:
  host: my-rds.us-east-1.rds.amazonaws.com
  port: 5432
  username: buildaharness
  database: buildaharness

redis:
  enabled: false          # disable Bitnami sub-chart
externalRedis:
  host: my-elasticache.abc.cache.amazonaws.com
  port: 6379
  database: 1
```

### Existing secrets

```yaml
# values.yaml
secrets:
  existingSecret: my-buildaharness-secrets   # K8s Secret with all required keys (including node-service-secret and memory-service-key)
```

### SSO / OIDC via Helm

```yaml
# values.yaml
oidc:
  enabled: true
  issuerUrl: https://keycloak.example.com/realms/buildaharness
  clientId: buildaharness
  redirectUri: https://adapter.your-domain.com/auth/sso/callback   # the callback is served by the adapter
  adminGroups: buildaharness-admins
```

Set `secrets.oidcClientSecret` to your OAuth2 client secret.

---

## SSO / OIDC (any deployment)

### Environment variables

| Variable | Description |
|---|---|
| `OIDC_ENABLED` | `true` to enable SSO login |
| `OIDC_ISSUER_URL` | OIDC issuer base URL — e.g. `https://keycloak.example.com/realms/buildaharness` |
| `OIDC_CLIENT_ID` | OAuth2 client ID |
| `OIDC_LINK_EXISTING_ACCOUNTS` | `true` to let SSO sign in to an account registered with a password, matched by email (default `false`) |
| `OIDC_CLIENT_SECRET` | OAuth2 client secret |
| `OIDC_REDIRECT_URI` | Full callback URL — must match what's registered with the provider |
| `OIDC_SCOPES` | Space-separated scopes (default: `openid email profile groups`) |
| `OIDC_GROUP_CLAIM` | JWT claim containing group names (default: `groups`) |
| `OIDC_ADMIN_GROUPS` | Comma-separated group names that map to org admin role |
| `OIDC_ORG_SLUG_CLAIM` | Claim used to resolve the target org (default: `org`) |
| `OIDC_AUTO_PROVISION` | `true` (default) creates users on first SSO login |
| `SCIM_BEARER_TOKEN` | Static bearer token for the SCIM 2.0 provisioning endpoint |
| `REFRESH_TOKEN_TTL_DAYS` | Refresh token lifetime in days (default: `30`) |

### Keycloak quick-start

Create a realm named `buildaharness`, add a client with:
- **Client ID:** `buildaharness`
- **Access type:** `confidential`
- **Valid Redirect URIs:** `https://your-domain/auth/sso/callback`
- **Group mapper:** map the `groups` claim to the access token

Then set `OIDC_ISSUER_URL=https://keycloak.example.com/realms/buildaharness` and the client credentials.

### SCIM provisioning

Point your IdP's SCIM provisioning at:

```
Base URL:  https://your-domain/scim/v2
Auth:      Bearer <SCIM_BEARER_TOKEN>
```

Supported operations: list users, get user, deactivate user (`PATCH` with `active: false`). User creation is handled automatically on first SSO login when `OIDC_AUTO_PROVISION=true`.

---

## Full environment variable reference

The complete, code-verified reference is [env-vars.md](./env-vars.md); this section is a short summary.

### Required secrets

| Variable | How to generate |
|---|---|
| `JWT_SECRET` | `openssl rand -base64 32` |
| `POSTGRES_PASSWORD` | `openssl rand -base64 24` |
| `LITELLM_MASTER_KEY` | `openssl rand -base64 32` |
| `LANGFUSE_NEXTAUTH_SECRET` | `openssl rand -base64 32` |
| `LANGFUSE_SALT` | `openssl rand -base64 32` |
| `LANGFUSE_ENCRYPTION_KEY` | `openssl rand -hex 32` (must be exactly 64 hex chars) |
| `REDIS_PASSWORD` | `openssl rand -base64 24` |
| `CLICKHOUSE_PASSWORD` | `openssl rand -hex 24` (alphanumeric/hex only; special characters break the ClickHouse migration URL) |
| `LANGFUSE_ADMIN_EMAIL` | your email |
| `LANGFUSE_ADMIN_PASSWORD` | your password |

### LLM keys

| Variable | Description |
|---|---|
| `OPENAI_API_KEY` | For LLM nodes using OpenAI models |
| `ANTHROPIC_API_KEY` | For Anthropic models via LiteLLM |

### Adapter tuning

| Variable | Default | Description |
|---|---|---|
| `REDIS_URL` | _(set by `docker-compose.yml`)_ | `redis://:<REDIS_PASSWORD>@redis:6379/1` — database 1 is the JWT blocklist |
| `ADAPTER_BASE_URL` | `http://localhost:8000` | Public adapter URL used in generated endpoint URLs |
| `A2A_BASE_URL` | `ADAPTER_BASE_URL` | Override for A2A endpoint URLs |
| `INVOKE_TIMEOUT_S` | `120` | Synchronous invoke timeout in seconds |
| `CORS_ORIGINS` | `http://localhost:3000,http://canvas:3000` | Comma-separated allowed origins |
| `JWT_TTL_DAYS` | `30` | Token lifetime in days |
| `MAX_BODY_BYTES` | `1048576` | Max request body size (1 MB) |
| `JOB_TTL_HOURS` | `4` | Hours before completed jobs are evicted |
| `TRUST_PROXY` | `true` | Reads `X-Real-IP`/`X-Forwarded-For` for rate limiting; set `false` if the adapter is internet-facing without a proxy |
| `LANGFUSE_EVAL_ENABLED` | `false` | `true` to register LLM-as-judge evaluator configs at boot |

### Langfuse (canvas)

Add to `.env.local` (never `.env` — Vite bakes these at build time):

| Variable | Description |
|---|---|
| `VITE_API_URL` | Adapter URL visible from the browser (default: `http://localhost:8000`) |
| `VITE_LANGFUSE_ENABLED` | `true` to enable canvas tracing |
| `VITE_LANGFUSE_PUBLIC_KEY` | Langfuse public key (same as `LANGFUSE_PUBLIC_KEY` in `.env`) |
| `VITE_LANGFUSE_HOST` | Langfuse host URL (default: `http://localhost:3001`) |

### Collaboration

| Variable | Default | Description |
|---|---|---|
| `VITE_COLLAB_SERVER_URL` | _(unset)_ | y-websocket URL — e.g. `ws://localhost:1234`. Leave unset to disable collab. The Yjs doc is always persisted to IndexedDB. |

---

## CI/CD pipeline

`.github/workflows/deploy.yml` runs on pushes to `main` (staging), `v*` tags (production), pull requests (build and test only, no push or deploy) and manual dispatch (including a "promote staging image to production" mode). Its jobs:

```
adapter-lint         ruff check + ruff format --check
adapter-typecheck    mypy
adapter-unit-tests   pytest tests/ + the MAF adapter tests
build-and-push       docker build -> ghcr.io (sha tag)          needs: the three above
promote-staging      re-tag the staging image as production     (manual promote only)
deploy-staging       deploy all reference flows, then smoke-test
deploy-production    deploy all reference flows, then smoke-test
```

`.github/scripts/deploy_flows.py` iterates `flows/*.json` and upserts each flow on the live adapter. `.github/scripts/smoke_test.py` checks `/health`, `/runtimes` (all 4), `/compile` for each of the 4 runtimes, `/run` plus polling until the job completes, and the default AgentCard at `/.well-known/agent.json`.
