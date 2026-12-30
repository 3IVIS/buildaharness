# Contributing to buildaharness

## Current state

v0.8.0, public alpha. The repository holds the shared libraries, the apps built from them and the workflow platform:

- **Libraries** — `@buildaharness/harness`, `runtime`, `app-node`, `flow-spec`, `react`, `canvas`, `proxy`, and the app tools `app-generator` and `app-exporter`
- **Apps** — Aielia (`@buildaharness/aielia`: Chat, Write and, in development, Email, Plan and Routines), with a CLI, a browser build (`packages/chat-ui`) and a desktop app (`packages/desktop`)
- **The Studio** — the browser app at [buildaharness.com/studio](https://buildaharness.com/studio/) (`src/studio`, `src/design`, `src/components/whole-app`): build, run and check a small app on a canvas, with your own key held in the tab. See [docs/platform/README.md](docs/platform/README.md)
- **Platform** — FlowSpec v1.0.0 with 29 node types (16 execution + 13 harness), the canvas, the LangGraph, CrewAI, Mastra and MS Agent Framework compilers, the adapter API (auth, runs, HITL, deploy, marketplace, eval), the node service, Langfuse tracing, Helm chart and Yjs collaboration

The documentation index is [docs/README.md](docs/README.md).

**Not in this repo:** a few things referenced in internal docs are maintained in a private overlay and are not part of
this public clone, for example a deeper architecture write-up (the public [docs/architecture.md](docs/architecture.md)
covers the same system for contributors). Optional extension points — a plugin manifest for the adapter, an `overlay/`
directory of extra example flows, a Compose override, and hook directories for the setup and stats scripts — are picked
up when present; a plain clone has none of them.

---

## Architecture Decision Records

Significant design decisions are recorded as ADRs and referenced throughout the code and docs by their `ADR-NNN` identifier. The records themselves are maintained outside this repo; the parts that are a contract for contributors are reproduced here (see **ADR-001 field contracts** under *Adding an adapter* below) and in `spec/CHANGELOG.md`. Open a new `[adr]` issue with new evidence to challenge an accepted decision — don't re-litigate in the original thread.

| ADR | Title | Status |
|---|---|---|
| ADR-001 | Codegen semantics: `output_key`, `*_expr`, `context_from`, `memory_write.tier` | Accepted |

---

## What we need

**Adapter runtime feedback** — if you use LangGraph, CrewAI, Mastra, or MAF seriously, tell us where the adapter generates wrong or unidiomatic code. Open an `[adapter]` issue with the spec JSON, generated output, and the correct output.

**New node types** — what flow pattern can't you express with the existing 29 types? Open a `[node-type]` issue with a concrete use case, proposed schema shape, and per-adapter mapping for all four runtimes.

**Community components** — publish tool wrappers to the marketplace via `POST /marketplace`. Especially needed: database connectors, cloud API wrappers, data transformation tools. See [Publishing a marketplace component](#publishing-a-marketplace-component).

**Eval integration feedback** — the eval harness (DeepEval + Ragas) and Langfuse LLM-as-judge are shipped. Tell us what's missing: in-flow quality gates, specific metric implementations, CI regression thresholds.

**`@buildaharness/canvas` consumers** — if you embed the canvas package in your own tool, open a `[canvas-pkg]` issue for anything that doesn't fit the current props API.

---

## Good first issues

Scoped, real gaps with a clear finish line.

### 1 · Make cross-run learning legible and deletable `[assistant]`

The assistant already learns across runs via `ExperienceStore`
(`packages/aielia/src/`), but there's no user-facing surface for it —
you can't see what it has generalised or forget a specific lesson. Add a
`/experience` CLI command (list + delete-by-id) and a short "What Aielia has
learned" section to the package README, sourced from the existing store API. Done
when a user can enumerate stored experience entries and delete one, with tests.

### 2 · Inverted index for transcript search `[assistant]`

Transcript search is a linear scan over every stored message
(`packages/aielia/src/`). Fine for now, O(n) per query as history
grows. Add an in-memory inverted index (token → message ids) built lazily on first
search and updated on append, falling back to the linear scan when absent. Done
when search returns identical results with the index enabled and a benchmark shows
the win past ~10k messages.

To pick one up, open an issue with the matching label describing your approach
before starting.

---

## Issue labels

| Label | Use for |
|---|---|
| `[spec]` | Schema changes — new fields, changed types, new constraints |
| `[node-type]` | New node type proposals or changes to existing types |
| `[adapter]` | Questions, bugs, or improvements specific to one runtime |
| `[adr]` | Proposing a new Architecture Decision Record |
| `[breaking]` | Anything that invalidates currently valid flows |
| `[docs]` | README, CHANGELOG, ADR, or in-schema `describe()` improvements |
| `[marketplace]` | Component publishing, install behaviour, seeder |
| `[deploy]` | REST/MCP/A2A deploy pipeline, shareable URLs, invoke endpoint |
| `[eval]` | Eval harness, LLM-as-judge, Langfuse scoring |
| `[observability]` | Tracing, token counts, Langfuse wiring |
| `[collab]` | Yjs real-time collaboration, presence, offline persistence |
| `[canvas-pkg]` | `@buildaharness/canvas` npm package — props API, embedding, theming |
| `[assistant]` | Aielia / `@buildaharness/aielia` — harness bridge, risk gate, tools, memory, CLI |
| `[chat-ui]` | `@buildaharness/chat-ui` browser build — approval UI, settings, `/chat` |

---

## Making schema changes

The FlowSpec shapes are defined once, in `spec/define.ts` (package `@buildaharness/flow-spec`). `spec/schema.ts` (the
published contract, with cross-field rules) and `spec/editor.ts` (what the canvas apps and the client runtime hold while
a flow is being built) are built from it; `src/spec/schema.ts`, `packages/canvas/src/spec/schema.ts` and
`packages/runtime/src/spec/schema.ts` only re-export it. `spec/schema.json` is derived; never edit it.

Every schema PR must include:

1. **`spec/define.ts`** — the change, with a `describe()` string explaining field semantics
2. **`spec/schema.json`** — regenerated: `npm run build -w spec && npm run gen:json-schema -w spec`
3. **`spec/CHANGELOG.md`** — one entry under the appropriate version header
4. **At least one example flow** in `flows/` demonstrating the change

Other packages import the built schema, so run `npm run build -w spec` after editing it (`npm ci` does this for you).

Spec version follows semver. Minor versions are additive only (new optional fields). Removing or renaming fields requires a major bump and a migration note in `CHANGELOG.md`.

---

## The Python server is frozen

The server is moving to TypeScript. Under `adapter/`, fix what keeps
the API working, but do not add harness, memory or API features, and do not add Python files:
`node scripts/check-frozen-python.mjs` (in CI) fails on one that is not in `scripts/frozen-python.json`. Tests are not
frozen. When you delete a file, take it off that list.

## Writing an adapter

A compiler turns a FlowSpec into code for one runtime. They live in `packages/compiler/src`, one file per runtime,
and export one function:

```ts
(spec: RawSpec) => { code: string; warnings: string[] }   // warnings reach CompileResponse.warnings
```

The input is the spec as written, not as a schema would normalise it. Every flow value ends up in code that gets
executed, so a compiler calls `checkShape` and `prepareForCodegen` (`codegen-guard.ts`) before anything else.

Register it in `compile.ts` (`COMPILERS`, `RUNTIMES`), in `adapter/compiler.py`, in `adapter/main.py`
(`SUPPORTED_RUNTIMES` and the compile dispatch) and in `adapter/run_api.py` if execution is also supported, and declare
what it really supports in `adapter/capability_manifest.py` (`/compile` returns 422 for a missing capability and a
warning for a partial one).

If execution requires a sidecar (like Mastra's Node.js runner), add it to `docker-compose.yml` and document the protocol.

### ADR-001 field contracts — all adapters must respect these

| Field | Contract |
|---|---|
| `output_key` | Node returns `{output_key: result}`. If absent on `llm_call`, return `{}` and log a warning. |
| `query_expr` / `key_expr` / `value_expr` | Bare JSONPath (`$.state.field`). Implement `_resolve(expr, state)` — see `packages/compiler/src/langgraph.ts`. |
| `context_from` on edges | Map to the runtime's native context mechanism. Generate a descriptive comment block if no native equivalent exists. |
| `memory_write.tier` | Map to the runtime's memory tier API. Generate a comment if no native tier system exists. |

### Support levels — measured, not declared

`spec/support.json` holds, for every node type and runtime, the level and the result of running the exported code.
`node spec/gen-support.mjs` generates the canvas's `NODE_SUPPORT_MATRIX` and the adapter's capability table from it. A
level is claimed only as far as `adapter/tests/test_export_support.py` shows it: add a case in
`adapter/tests/exports/baseline.py` for a new node type, and run it with `EXPORT_BASELINE=1`.

### Testing your adapter

Golden files in `packages/compiler/fixtures/golden/<runtime>/` hold the output for every flow in `flows/` and
`packages/compiler/fixtures/flows/`; a `*.golden.test.ts` beside each compiler requires it to stay byte-identical.

```bash
npm run bundle -w packages/compiler            # the API and the Python tests run this bundle
npx vitest run packages/compiler
UPDATE_GOLDENS=1 pytest adapter/tests/test_export_golden.py   # after an intended change, then review the diff
```

---

## Adding a node type

Touches these places:

1. **`spec/define.ts`** — Zod schema entry with `describe()` strings, added to `nodeMembers` (or `HarnessNode`)
2. **`spec/support.json`** — a support row, backed by a case in `adapter/tests/exports/baseline.py`
3. **`packages/runtime/src/executors/`** — add or skip an executor, depending on whether the client runtime runs the type or passes it through
4. **`packages/canvas/src/canvas/nodes/BaseNode.tsx`** — icon, colour and label for the embeddable canvas
5. **`src/store/index.ts`** — `NODE_DEFAULTS` entry
6. **`src/canvas/nodes/NodeComponents.tsx`** — the React component, exported by name
7. **`src/canvas/nodes/index.ts`** — add to the `nodeTypes` export map
8. **`src/components/ConfigPanel.tsx`** — panel function + entry in `PANEL_MAP`
9. **`src/canvas/nodes/BaseNode.tsx`** — icon (`NODE_ICONS`) and colour (`NODE_HEX`)

### Adding a harness node type

Harness nodes (those inside `src/canvas/nodes/harness/`) need one additional step:

9. **The node service** — a harness node runs in the node service, so the node type's behaviour is a function in
   `packages/harness/src/canvas-nodes/canvas-nodes.ts` (served by `packages/node-service`), and the compiler writes the
   same one-call client code for every type (`serviceBody` in `packages/compiler/src/harness-service.ts`). Add the type to
   `HARNESS_NODE_TYPES` in `packages/compiler/src/harness-wiring.ts`, a case to
   `packages/harness/fixtures/canvas-nodes/canvas-nodes.json` (frozen Python capture: add cases by hand) and its
   service-mode text to `packages/compiler/fixtures/golden/harness-nodes-service.json` (`UPDATE_GOLDEN=1`). The
   in-process Python code generators (local mode) were retired on 2026-12-10.

---

## Canvas contributions

```bash
npm install
npm run dev      # → http://localhost:3000
npm test         # Vitest — must stay green

# Canvas package (packages/canvas/)
npm run build:canvas     # lib build → packages/canvas/dist/
npm run test:canvas      # canvas-package tests
npm run typecheck:canvas # TypeScript check
```

The canvas must never break spec round-trip. `npm test` validates all 5 reference flows through import → canvas state → export → Zod parse.

### `@buildaharness/canvas` package contributions

The canvas package in `packages/canvas/` uses a **per-instance Zustand store** via `createStore()` — not a module-level singleton. This is intentional so the component is safe to mount multiple times on a page. Any contribution that introduces module-level mutable state will be rejected.

Props changes require updating `packages/canvas/src/BuildAHarnessCanvas.tsx` and `packages/canvas/README.md`.

### Collab contributions

Real-time collab lives in `src/collab/`. The Yjs document structure (`doc.ts`) and the bidirectional sync with Zustand (`syncToYjs.ts` / `syncFromYjs.ts`) are the core of the layer. Any change that causes the Yjs doc and the Zustand store to diverge will cause split-brain for collaborators — test this carefully.

The y-websocket server is stateless with respect to the flow spec (it only relays CRDT ops). Do not add server-side state to the collab infrastructure.

---

## Working on Aielia & the npm packages

No Docker, no stack. `@buildaharness/aielia` and its front ends run
against `@buildaharness/harness` + `@buildaharness/runtime` by workspace link.

```bash
npm install
npm run build:harness && npm run build:runtime      # workspace deps the assistant imports

# CLI — the fastest loop. Needs a model key (Anthropic / OpenAI / OpenRouter).
printf 'what time zone is Tokyo in?\nexit\n' | \
  ASSISTANT_LLM_BACKEND=anthropic ASSISTANT_API_KEY=sk-ant-... node packages/aielia/dist/cli.js
# or, without a build step:
npm run cli --workspace=packages/aielia

# Browser build (chat-ui / the /chat page)
npm run dev --workspace=packages/chat-ui           # → http://localhost:3010, paste a key in Settings

npm test --workspace=packages/aielia   # must stay green
npm test --workspace=packages/chat-ui
```

The full 11-layer harness runs client-side every turn — the harness loop itself
makes no LLM calls (it's synchronous state-machine bookkeeping), so the per-turn
cost is the model calls the turn itself makes (a risk-gated turn makes no reply call). `packages/aielia/README.md`
is the design reference; keep it in sync with behaviour changes. Any change to
risk classification, the tool-policy gate, or the approval flow needs a test that
pins the new behaviour.

### One implementation per feature (CLI and chat-ui)

The CLI (`packages/aielia/src/cli.ts`) and the chat app (`packages/chat-ui`, the web build and the Tauri desktop app)
run the same assistant, so a feature is written once, in `packages/aielia/src`, as a pure function or a small module with
no `node:*` and no DOM imports (it is bundled into the browser build), and exported from `index.ts`. A surface contains
only platform plumbing it must have (filesystem, process spawn, HTTP client, DNS, config store) and the rendering of
what the shared code returns. If a surface needs a different behaviour, the difference is a parameter of the shared
code, not a second copy.

- **Adding a slash command:** add an entry to `COMMAND_REGISTRY` (`commands.ts`), `both` or with a `reason` for the
  surface that does not have it. The CLI's `/help` is derived from it. Two tests fail when a surface and the registry
  disagree: the dispatch table in `cli.test.ts`, and `COMPOSER_COMMANDS` in `chat-ui/src/composer-commands.test.ts`.
  A command on both surfaces puts its argument handling in a shared pure function (see `project-command.ts`,
  `undo-action-command.ts`) and each surface renders the result.
- **Deciding what a finished turn shows:** `presentTurnResult` and `NO_TRACE` (`turn-presentation.ts`). The CLI prints
  it and chat-ui renders it; do not read the status branches of `AssistantTurnResult` in a surface.
- **Building the assistant:** `buildAssistantOptions(config, platform)` (`assistant-options.ts`). A surface supplies
  its client, storage and tools, and picks a `features` preset. A config-derived option is one edit there; the
  parity test `assistant-options.test.ts` snapshots which keys each surface passes.
- **Adding a setting that an environment variable can pin:** one entry in `ENV_KEYS` (`config-keys.ts`), read by both
  the CLI (`ASSISTANT_*`) and the Vite build (`VITE_ASSISTANT_*`), plus the key in `CONFIG_KEYS` and the type.
- **When two copies already exist:** do not just keep one. Read both, list every difference, take the best as the base
  and fold in what the other does better, and record it in the pull request.

If you touch a counted number quoted in `README.md` / `README_CN.md` / `docs/`,
run `node scripts/gen-stats.mjs` (CI runs `--check`). Test counts are not checked; at release time `--tests` refreshes them.

While working, `npm run test:changed` runs only the tests touched by your changes since `origin/main`, and waits if another
run started this way is going on. CI runs the whole suite on every pull request.

---

## Working on the Studio

The Studio is `src/studio` (popups, running, keys), `src/design` (the design file and its editing) and `src/components/whole-app` (the canvas view). Every promise it makes to a person is a named check in `scripts/studio-evidence.mjs`, run in a real browser: add or change a check in the same pull request as the behaviour ([how to run them](docs/tests-and-scripts.md#the-studios-checks)). A few rules that have each cost time:

- A person's model key is held in memory for the tab only. Never write it to storage, an address or a saved file.
- Code in `src/studio` may not import `packages/aielia`; a thing both need (the provider directions, for one) goes in `packages/runtime`.
- A new hash route (`#something`) must also be added to the route guard of the hosted shell; tell the maintainers in the pull request.
- Do not add a second drawing of an app next to the canvas: the canvas draws it, and a new box type is added there (`src/canvas/nodes`).

---

## Dependency direction

```
spec < harness < runtime < nodes < aielia < chat-ui
```

A package imports only what is to its left. `react` sits beside the stack (it may use `runtime` and below); `canvas`, the
canvas app in `src/` and `compiler` may use `spec` and `nodes`; `app-generator` (writes an app from a design file) reads `spec`, `runtime` and `nodes`, and what it writes depends only on the published libraries; `proxy` and `desktop` import no other package. The
sources of `harness`, `runtime` and `nodes` also import no Node built-ins, because they run in the browser: take the
platform service as an argument.

`npm run lint` enforces this (CI runs it). The table is `scripts/eslint-layers.mjs`; a new package needs a row there.
If an import is rejected, move the shared part down a layer or pass it in. Do not disable the rule.

---

## Aielia's behaviour gate

Aielia is the product the shared packages are built for, so a change to `spec`, `harness`, `runtime` or `nodes` is
accepted only if Aielia still behaves.

| Check | What it is | When |
|---|---|---|
| Unit tests | `npm test` in the changed package, `packages/aielia` and `packages/chat-ui` (build the changed package first: the others import its `dist`) | Every change; CI |
| CLI / chat app parity | `assistant-options.test.ts`, `commands.test.ts`, the dispatch table in `cli.test.ts` and `turn-presentation.test.ts` (aielia); `composer-commands.test.ts` (chat-ui); `e2e/parity.spec.ts` (browser workflow) | Every change; CI |
| Scenarios, scripted model | `packages/aielia/gate/`: a small fixed set, free to run | Every change; CI |
| Scenarios, real model | The same set with a real model and a judge, compared with a recorded baseline | Changes that can alter what a model is told, or what is done with its answer |

The first three must pass. For the real run, the proposed rule is: a scenario that passed in every baseline run and
fails twice in a row with the change blocks it; record the result and cost in the pull request. It spends money, so ask a
maintainer first. The runner is `packages/aielia/gate/real-run.ts` (see its README); the baseline records are kept by
the maintainers. **The pass rule is not confirmed yet.**

---

## Publishing a marketplace component

```bash
curl -s -X POST http://localhost:8000/marketplace \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "slug":        "my-tool",
    "name":        "My Tool",
    "description": "Does something useful",
    "category":    "tool",
    "icon_emoji":  "🔧",
    "npm_ref":     "@my-scope/my-tool",
    "source":      "npm",
    "node_spec":   {"type": "tool_invoke", "tool_id": "my_tool", "data": {"label": "My Tool"}},
    "tool_def":    {
      "tool_ref": "@my-scope/my-tool",
      "source": "npm",
      "description": "Does something useful",
      "input_schema": {"type": "object", "properties": {"input": {"type": "string"}}, "required": ["input"]}
    },
    "tags": ["category", "keyword"]
  }'
```

**Slug rules** — kebab-case, `[a-z0-9][a-z0-9-]*[a-z0-9]`, max 80 chars, globally unique.  
`node_spec.tool_id` must equal `slug.replace("-", "_")`.  
User-published components start unverified. The `@buildaharness` verified badge is reserved for the six seed packages.

---

## Adding example flows

Example flows live in `flows/`. A valid flow must:

- Pass validation against `spec/schema.json`
- Include `position` coordinates on all nodes
- Have a `description` field
- Exercise at least one feature not covered by the flows already there
- Follow naming: `NN-descriptive-name.json`

---

## Adapter test suite

```bash
npm ci    # the adapter compiles with packages/compiler; this builds it
# Main suite (SQLite in-memory, no stack required)
pytest adapter/tests/ -v
pytest adapter/tests/test_maf_adapter.py -v    # MAF suite
pytest adapter/tests/test_sso.py -v            # SSO/OIDC + SCIM suite

# Harness (TypeScript; the Python harness was deleted on 2026-12-10)
npm run test:harness

# What adapter/tests keeps of it: compile switches, service mode and the harness-state endpoints
pytest adapter/tests/test_harness_p0.py adapter/tests/test_harness_state_schema.py adapter/tests/test_harness_q3_ask_question.py adapter/tests/test_harness_integration_*.py -v
```

Tests use an in-memory SQLite database via the `client` fixture in `conftest.py`. New test files must:

- Use `client` and `auth_headers` fixtures from `conftest.py`
- Register a fresh user per test with a unique email address
- Mark all async tests with `@pytest.mark.asyncio`

---

## Database migrations

The current migration chain is `0001 → 0013`. Add new migrations as `000N_descriptive_name.py` in `adapter/migrations/versions/`:

```python
revision: str = "0014"
down_revision: str | None = "0013"

def upgrade() -> None:
    op.create_table("my_table", ...)

def downgrade() -> None:
    op.drop_table("my_table")
```

Use `postgresql.UUID` and `postgresql.JSONB` in migrations. In `db.py` ORM models, use the `_UUIDType` and `_JSONBType` wrappers — these fall back to `TEXT` on SQLite so the CI test suite works without Postgres.

---

## Code of conduct

Be direct. Disagree on specifics, not people. If a decision is documented in an ADR, a closed issue, or the CHANGELOG — open a new issue with new evidence rather than re-litigating the original thread.
