# Browser run spike: can a generated app run inside a browser tab?

Status: spike finished 2026-12-16. Prototype: `prototypes/browser-run/` (a Vite page, not a workspace package, not published).
Question from `plans/buildaharness_platform_plan.md` (sections 5.2 and 7, Phase 1, "Run in the browser"): the generator writes a Node command-line project; can the same design run in a tab, with approvals, a trace and spend?

**Verdict: yes, with changes, and the changes are small.** The generated app core already depends on the environment only through four ports. Bundled unmodified for the browser (one alias, see 2) it runs both designs; every behaviour case of both designs passes in headless Chromium. The work is making that a first-class, tested output, plus one architectural decision (section 6) that the spike surfaced and that matters more than the code.

## 1. Map: what the generated code needs from Node

Generated with `buildaharness-generate` from `packages/app-generator/examples/notes` (note-check, 29 files) and `packages/doc-triage-reference` (doc-triage, 40 files).

### 1.1 Every Node-only import and who supplies the port

| Where | Import / global | What for | Port that replaces it in a browser | Supplied by |
|---|---|---|---|---|
| `src/main.ts` | `process.argv`, `process.env`, `process.exitCode` | start the command line | none: the browser has no entry like this | the page (Studio) |
| `src/cli.ts` | `process.stdout`, `process.env`; `@buildaharness/app-node` (arg parsing, readline prompter, terminal render, `runCli` host) | the command line and its prompts | the screen: `app.session` events and `Decision` objects rendered as HTML | the page (Studio) |
| `src/ports.ts` `nodePlatform()` | `@buildaharness/app-node`: `appPaths` (`os.homedir`, `node:path`), `nodeFsBackend` (`node:fs/promises`), `fileSettingsStore` (`node:fs`, atomic write, `node:path`) | the user's folder, the data folder, the settings file | `Platform.fs` (`FsBackend`), `Platform.dataDir`, `Platform.settings` (`SettingsStore`) | browser ports: IndexedDB `FsBackend`, localStorage `SettingsStore` (prototype `src/browser-ports.ts`) |
| `src/render.ts` | `@buildaharness/app-node`: `oneLine` | strip terminal control characters from names and reasons | none needed: it is a pure string function (`app-node/src/terminal.ts` imports nothing). Only its location is wrong | library move (5.2) |
| `test/*.test.ts` (generated tests, not part of the app) | `node:fs`, `node:path`, `node:url` | read `cases/*.json` | not needed in a bundle | vitest, Node only |

Nothing else. `src/app.ts`, `src/actions/*`, `src/judgements/*`, `src/decisions/*`, `src/model.ts`, `src/settings.ts`, `src/identity.ts` import only `@buildaharness/runtime` and `zod`; they use no `process`, `Buffer`, `fs`, `path`, `child_process`, `readline` or `stdout`. `@buildaharness/runtime` has no `node:` import anywhere in `src` (grep, non-test files) and its built `dist` has none; `@buildaharness/runtime/testkit` is documented and verified browser-safe.

### 1.2 What goes through ports (and so is already environment-neutral)

| Port | Type | In Node | In the browser prototype |
|---|---|---|---|
| Files | `FsBackend` (`readTextFile`, `writeTextFile`, `removeFile`, `mkdir`, `readDir`, optional `rename`, `stat`, `realpath`) | `nodeFsBackend()` | `openBrowserFs()`: a Map written through to IndexedDB. The generated code needs `stat` and `rename` (listing, size limits, the file mover); `realpath` is optional and absent |
| Where it keeps records | `dataDir` string + `FileSystemAdapter` over the same `FsBackend` | `~/.<app>/data` | `/data` in the same backend (kept records, pending approvals, move log) |
| Settings and spend total | `SettingsStore` (`getSetting`, `setSetting`) | JSON file | localStorage under a prefix, in-memory fallback if storage is blocked |
| Model | `ILLMClient` (`Platform.client`, or built by `createModel` from `provider` + `apiKey`) | `createModelClient` -> `fetch` | the same `createModelClient`; or the testkit `scriptedModel` passed as `client` |
| Spend meter | `createCapMeter(store, pricing)` over the `SettingsStore`; `createCappedClient` | file-backed | localStorage-backed; same code |
| Clock | none injected: the generated code has no clock or random (the generator promises identical bytes) | n/a | n/a |
| Folder to read | a `folder` setting (a path string) -> `DocumentFolder { fs, root, ... }` | a real path | the constant `/docs`; the user's documents are written there from a file input |
| Approvals | `createApprovals({ store: fileStore(fs, pendingDir), kinds })` | files | same, in the browser `FsBackend` |

## 2. What was built (`prototypes/browser-run/`)

- `generate.sh` runs the real generator on both designs and copies `src/` (minus `cli.ts`, `main.ts`, `index.ts`) and `cases/` into `generated/<id>/`. The generated app core is **not edited**.
- `vite.config.ts`: one alias, `@buildaharness/app-node` -> `src/shims/app-node.ts`. The shim re-exports the pure `oneLine` from app-node's own source and stubs the three Node helpers used only by `nodePlatform()` (never called in the browser; Rollup drops them).
- `src/browser-ports.ts`: IndexedDB-backed in-memory `FsBackend` (documents, kept records, pending approvals and the move log survive a reload) and a localStorage `SettingsStore`. About 120 lines.
- `src/designs.ts`: the two apps' unmodified `createApp` and settings, the cases (`import.meta.glob` over `cases/*.json`), a case target (the same adapter as the generated `test/cases.test.ts`, without `node:fs`) and a helper that adds token usage to the scripted replies so the spend meter moves.
- `src/main.ts` + `index.html`: the page. Choose a design; upload documents with a file input (or load one of the design's cases); run an action; approvals appear as cards with the summary, details, items, warnings and whether it can be undone, with Approve and Decline; a numbered trace of steps (progress counts, stages, decisions, ends); the spending total against the cap; the result rendered with the generated `render.ts` functions; a button that runs every case of the design in the tab.
- Model: scripted (the case's own `model` script through the testkit `scriptedModel`, keyless) or live (the runtime's `createModelClient`; the key is typed into the page and held in a JS variable only).
- `check-no-node-imports.mjs`: scans the built bundle. `evidence.mjs`: Playwright drives the built page.

Run it: build the libraries as usual (spec, harness, runtime, nodes, app-node, app-generator), then in `prototypes/browser-run`: `./generate.sh && npx vite build && node check-no-node-imports.mjs && node evidence.mjs` (Chromium from the repo's `@playwright/test` 1.63.0; no Docker was needed here).

## 3. Evidence (headless Chromium, Playwright 1.63.0)

`node evidence.mjs`, all PASS:

- A real case of doc-triage (`10-move-approved`): review (progress "Judging needs action: 2 of 2"), stage a move, the approval card names `a.txt -> needs-action/a.txt`, approve, the file is moved in the tab's file system. Trace of 7 lines before the approval, spend `$0.0021 of $0.50 cap`. Screenshots: `screenshot-1-approval-pending.png`, `screenshot-2-after-approval.png`.
- A staged approval survives a tab reload (it is in the `FsBackend`) and can then be approved.
- The file system survives a reload (IndexedDB).
- **All 14 doc-triage cases and all 7 note-check cases pass in the browser** (`screenshot-3-cases.png`), using the testkit `runCase`/`assertCase` on the browser build. These include hostile names, a file changed between staging and approval (refused), undo, an answer in a fence with a bad entry and a model call error.
- Upload control: two files set through the file input appear in the tab file system.
- Live path (`screenshot-4-live-path.png`): the runtime's Anthropic client, with the key typed into the page, calls `https://api.anthropic.com/v1/messages` from the tab with `x-api-key` and `anthropic-dangerous-direct-browser-access: true`; the real streaming parser reads the reply and the app keeps the verdicts. The endpoint was answered by a Playwright route, so **no real provider call was made** (no key; see 7).
- The key is in neither localStorage nor IndexedDB afterwards. No request left the page except the intercepted provider endpoint. No page errors.
- Bundle has **no `node:` import and no Node built-in import** (`check-no-node-imports.mjs` over the Vite output; the shim's stubs were dropped).
- `tsc --noEmit` over the prototype and the generated sources is clean.

Bundle size (Vite 5 production build, minified): the whole demo page 424 kB, 124 kB gzip. The app core alone (`createApp` + settings + browser ports, doc-triage, no testkit, no case files, no UI) is 341 kB, 103 kB gzip. Most of that is the `@buildaharness/runtime` barrel the generated code imports from (zod, the model clients, parts); a design adds a few kB of its own code. For comparison, Aielia's web build is far larger (its `offline-session` chunk alone is 1.2 MB). Tree-shaking by `sideEffects: false` plus subpath imports could shrink the runtime share; not attempted.

## 4. What worked as is, and what needed code

Worked as is (no change to the generator or the libraries): the whole app core, the case runner, the scripted model, approvals bound to what was shown (the fingerprint check), undo, the cap meter and capped client, the document listing limits, the model clients (they already send Anthropic's browser opt-in header).

Needed code (all in the prototype, none in the libraries):

1. A browser `FsBackend` (IndexedDB write-through). `fakeFs` from the testkit is in-memory only and is a test helper, not a product part.
2. A browser `SettingsStore` (localStorage).
3. The `@buildaharness/app-node` alias, only because `ports.ts` and `render.ts` import that Node package at module level.
4. The page itself: upload, actions, approvals, trace, spend.

No library bug was found; no library file was changed.

## 5. What the generator and libraries must change to make a browser entry first class

### 5.1 Generator (`packages/app-generator`)

1. **Split `ports.ts`.** Keep in `ports.ts` the environment-neutral part (`Platform` type, the folder configuration constants, `<port>Root`, `<port>Folder`, `dataAdapter`); move `nodePlatform()` into `node-ports.ts`. Today one file mixes both and imports `@buildaharness/app-node`, which is the only reason a bundler needs help.
2. **`render.ts` takes `oneLine` from `@buildaharness/runtime`** (see 5.2), not from app-node.
3. **Emit `src/core.ts`** (the exports of today's `index.ts` minus the command line and `nodePlatform`) and make `index.ts` re-export it plus the CLI. Add `"exports": { ".": ..., "./core": ... }` to the generated `package.json`, so a bundler imports `<app>/core`.
4. **A target option:** `--target node|browser|both` (default `both`; today's output is `node`). `browser` adds `src/browser.ts`, a small file next to `main.ts`:
   ```ts
   export function createBrowserApp(opts: { values: Record<string, unknown>; client?: ILLMClient; fs?: FsBackend; settings?: SettingsStore }): App
   ```
   It fixes `folder` to `/docs`, uses the shared browser ports (5.2), takes the API key as an argument that is never given to a store, and returns the same `App` (`session`, `approvals`, `model()`). It contains no UI: the Studio's Run panel is the UI. Emit it as a module, not a page.
5. **Emit a machine-readable `app.manifest.json`** (or export `MANIFEST` from `core.ts`): actions with their input JSON Schema (already in `session.describe()`), settings with `secret` flags, folder ports (which the browser fills by upload), the model backends the design allows, and the **required capabilities** (5.3 of the plan). The Studio uses it to build forms and to say "runs in your browser" or "needs the installed runtime" without running anything.
6. **Refusals the browser adds:** a design with `custom_actions` is fine as code but cannot be run without a build step (section 6); a design whose ports or parts need a Node-only capability (7) gets `capabilities` that name it, and `--target browser` fails with the design path of the cause.
7. **Proxy backend.** The generator refuses `proxy` today ("model backends that need more than a key"). Plan decision 15 (point at a proxy you control) needs the `proxy` backend with `proxyUrl` and `authToken` as settings. The runtime already supports it (`createModelClient({ backend: 'proxy', proxyUrl, authToken })`).
8. **Tests:** a generator test that the emitted `core.ts` closure has no `node:` import (walk the emitted files, as `check-no-node-imports.mjs` does on a bundle), and an emitted `test/browser.test.ts` that runs the cases against `createBrowserApp` with fake-indexeddb (or jsdom) so a regenerated browser entry cannot rot.

### 5.2 Runtime and app-node libraries

1. **Move the terminal text functions** (`stripTerminalControls`, `oneLine`, `indentBlock`) from `@buildaharness/app-node` to `@buildaharness/runtime` (app-node re-exports them: no break). Browsers also render names from files and models, and the same escaping step belongs in the shared part. About a day with tests.
2. **New subpath `@buildaharness/runtime/browser`** with the shared browser ports:
   - `openIdbFsBackend({ dbName })`: the prototype's `openBrowserFs`, hardened (below), with an `FsBackend` contract test that both it and `nodeFsBackend` must pass (there is no shared fs contract suite today).
   - `createLocalSettingsStore(prefix)` (localStorage with in-memory fallback). Dexie is already a runtime dependency; the settings store can use it instead if one storage engine is preferred.
   - `createSessionKeyHolder()`: the key lives in a closure; `get()`, `set()`, `clear()`; no serialisation, `toJSON` throws; opt-in "remember on this device" is a separate, explicit wrapper (plan decision 15).
   - `writeUploadedFiles(fs, root, files, limits)`: from a `FileList`/array of `File`, with the same limits the folder port declares (extension list, `maxFileBytes`, `maxFiles`), name sanitising (no `/`, no dot segments, duplicates refused or suffixed, never silently overwritten) and a result listing what was left out and why, in the shape `listDocuments` already returns. Binary and extractor types (PDF, Word) stay refused until the extractor port exists.
   - `exportFiles(fs, root)`: a zip or per-file download of the tab's file system, because "approve a move" in a tab changes only the tab's copy (see 7).
   Hardening for the IndexedDB backend (not in the prototype): a real transaction for `rename` (put and delete in one transaction; the prototype's is two), a storage quota error mapped to a readable message, a `navigator.locks` lock so two tabs do not interleave writes, `navigator.storage.persist()` asked once, a total size limit.
3. **Capability tags** per part, computed from `parts.json`: of the 296 parts, 234 are implemented in `@buildaharness/runtime` and are browser-safe by construction, 20 in `@buildaharness/app-node` (Node-only: `node_fs`, `file_settings_store`, `app_paths`, `shell_command`, `claude_cli_node`, the `cli_*` parts, `network_containment`, `node_self_update`, `git_exclude`, `json_config_store`, `file_consent_store`, `node_resolver`), 27 mail parts (`runtime/mail`, transport-dependent), 6 tool-server parts (loopback server), 5 web parts (`pinned_fetch` pins DNS, Node only; the rest need CORS). The catalogue gets `requires: ['filesystem' | 'shell' | 'mail-transport' | 'background' | 'long-run' | 'local-network' | 'node-service']` from this and reviewed overrides.
4. `@buildaharness/runtime` already works in a browser; add `"sideEffects": false` (after checking) and make sure `createModelClient` and the clients are reachable through subpaths, so a design that does not use a part does not pay for it.

### 5.3 Which ports are shared parts and which are per-environment

| Port | Shared part (runtime) | Per environment |
|---|---|---|
| `FsBackend` contract, `FileSystemAdapter`, `fileStore`, `adapterRecordStore`, `listDocuments`, file mover, approvals | yes (exist) | |
| `FsBackend` implementation | the contract suite | Node: `nodeFsBackend` (app-node); browser: `openIdbFsBackend` (runtime/browser, new); remote: database |
| `SettingsStore` | the interface, `createMemorySettingsStore` (exist) | Node: file; browser: localStorage or Dexie (new); desktop: Rust-side |
| Model client + key | `createModelClient`, cap meter, capped client (exist) | key holder: browser session variable (new) / keychain / env; transport: direct, proxy |
| Upload into a folder port | `writeUploadedFiles` (new) | browser only |
| Entry and screen | `session.describe()`, `Decision`, events (exist) | CLI (app-node) / Studio Run panel |

## 6. The architectural question the spike surfaced: where does the bundle come from?

The generated app is straight-line TypeScript (the generator's README says "no flow interpreter at run time"). A browser cannot run TypeScript; something has to compile it. For Phase 1's single template this is not a problem; for "edit the design, run it" it is the real decision:

- **A. Pre-built template bundles (recommended for Phase 1).** The Studio's build runs the generator on each shipped template and bundles `core.ts` + `browser.ts` (the prototype's pipeline, in CI). A user changes settings, documents, the model and the cases; they do not change the design's code. Cost: none beyond 5.1/5.2. Limit: a changed design needs a new build.
- **B. In-browser compile** with esbuild-wasm (about 10 MB wasm, loaded lazily) over the generated files plus the published libraries from a CDN or a cache. Needed when the user edits the design or writes a `custom_actions` file and presses Run. About 2 to 3 weeks and a real security review (the user's code runs with the page's origin; run it in a sandboxed iframe or a Worker with no storage access).
- **C. A generic design runner** (the runtime interprets the design file instead of running generated code). Cleanest for portability (one engine for browser and package), but it is a second implementation of what the generator emits and the generator's tests (generated app versus reference app on every case) would have to cover it. Not recommended in Phase 1.
- **D. Build on a server** (the adapter), return the bundle. Contradicts the point of running locally and brings back hosting; keep only as an option for Phase 6.

## 7. What cannot run in a browser, and why

| Capability | Parts / examples | Why it cannot run | Instead |
|---|---|---|---|
| Reading a user's folder | `node_fs`, folder ports with a path | no path access; File System Access API is Chromium only, per-session permission, no symlink or `realpath` semantics | upload (decision 14); Chromium-only directory picker later |
| Changing the user's real files | `parts.file_move` on the real folder | the tab holds copies; an approved move changes the tab's copy only | `exportFiles`; the installed runtime for real moves. The shell must say this next to the Approve button |
| Shell commands | `shell_command`, `approval_kinds` command kind | no process spawn | installed runtime |
| `claude` CLI backend | `claude_cli_node`, `claude_cli_client` | spawns a process, loopback gate server | installed runtime; the browser offers keys or a proxy |
| Mail transport | IMAP/SMTP in `runtime/mail` | raw TCP sockets do not exist in a browser | a bridge or the installed runtime; provider HTTP APIs (Gmail, Graph) work only with OAuth and CORS |
| Local network and loopback services | `tool_server_*`, node service, `network_containment` | no sockets; mixed-content and CORS limits | installed runtime |
| DNS pinning for fetch | `pinned_fetch` (`node:dns`) | no DNS control; SSRF protection moves to the proxy | proxy route (`/web/*`) |
| Web fetch and search to arbitrary sites | `web_tools` | CORS blocks most sites | the hosted or own proxy |
| Long and background runs | long action loops, schedules | tabs are throttled and closed; no background execution | records are idempotent (cases 02 and 03 re-run only what is new), so a closed tab resumes with `again`; real background work needs the package |
| Self-update, git exclude, consent file store, config file | `node_self_update`, `git_exclude`, `file_consent_store`, `json_config_store` | files, processes | not applicable |
| Binary extractors (PDF, Word) | extractor port (generator refuses it today) | not built; parsers can run in a Worker | later |

CORS and keys, in short:
- Anthropic accepts direct browser calls with `anthropic-dangerous-direct-browser-access: true`, which the runtime client already sends (asserted in `anthropic-client.test.ts` and in this spike's live-path check). Other providers' CORS behaviour (OpenAI, OpenRouter, DeepSeek) was not tested here; none of this was checked live here, so each provider needs a live check and a fallback to the proxy. Provider changes can break browser access without notice, so the proxy option stays.
- The key is in a page variable only. Any script in the page's origin can read it: no third-party scripts on the Studio origin, a strict CSP (`script-src 'self'`, `connect-src` limited to the providers and the proxy), and the Run panel must never log the key or put it in a trace, an export or a `.bah`. The cap meter's total is in localStorage; the user can clear it, so the cap guards against mistakes, not against the user.
- "Remember on this device" (decision 15) is encrypted-at-rest in name only in a browser (the decryption key sits beside it). Say so plainly, as the plan already intends.

## 8. Risks and what was not tested

- No real provider call was made (no key available); streaming, usage and error mapping were exercised against a recorded-shape mock only. Do one paid check per provider in Phase 1.
- Only Chromium (Playwright 1.63.0, headless). Firefox, Safari (IndexedDB eviction after 7 days of no use in Safari, private-window blocks), phones: not tested.
- IndexedDB quota, large documents (`maxChars` caps what the model sees, but a 100 kB file is read whole) and many files: not measured.
- The prototype's `rename` is not atomic (a crash between the put and the delete leaves a copy). The generated move uses `stat`/`rename` and checks the target; fix in the shared backend.
- Two tabs on one database: not handled.
- Pending approvals persist across a reload (tested), but a decision answered after the design or the files changed is refused by the fingerprint check (tested in the cases), which is the right behaviour.

## 9. Effort estimate, Phase 1 browser run path

One engineer who knows the runtime; weeks of focused work including tests and review:

| Item | Weeks |
|---|---|
| Runtime: `oneLine` move; `runtime/browser` (IndexedDB `FsBackend` with an fs contract suite, settings store, key holder, `writeUploadedFiles`, `exportFiles`) | 1.5 |
| Generator: ports split, `core.ts`, `--target`, `browser.ts`, manifest and capabilities, proxy backend, emitted browser test, generator tests | 1.5 to 2 |
| Template build pipeline (option A): bundle `core.ts` + `browser.ts` per template in the Studio build, size budget, no-`node:` check in CI | 0.5 |
| Studio Run panel: upload, actions with input forms from the manifest, approvals, trace, spend and cap, result rendering; key setup (reuse of the wizard), "runs here / needs the runtime" banner | 2 |
| Playwright e2e in CI (adapting `packages/chat-ui` setup and `browser-e2e.yml`), a paid live check per provider, Firefox and Safari pass | 1 |
| **Total** | **6.5 to 7 with one person; about 4 to 4.5 calendar weeks with two (runtime and generator in parallel with the panel)** |

Option B (in-browser compile) would add 2 to 3 weeks and is not needed for the first exit criterion ("picks the template, adds a key, runs it, sees the trace, exports the project").

## 10. Recommendation

Go. Make the browser entry a generated output with `--target browser|node|both` and a shared `@buildaharness/runtime/browser` subpath; ship Document Intelligence as a pre-built template bundle (option A) in Phase 1; defer in-browser compiling (B) until the design view needs "edit and run". Do the two cheap library moves (`oneLine` into runtime, `ports.ts` split) first: they remove the only reason a bundler needs the alias, and they are mechanical. Put the plain statement about the tab's copy of the files (approved moves change the tab's copy; export them) in the Run panel before anything else: it is the one place where "runs in the browser" is easy to misread as "changed my files".
