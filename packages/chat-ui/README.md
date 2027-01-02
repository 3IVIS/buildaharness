# @buildaharness/chat-ui

A minimal chat UI wrapping `PersonalAssistant.create()` from
`@buildaharness/aielia` directly — no FlowSpec/canvas involved,
this is the assistant's own UI, not the flow editor.

Ships as a normal web app first, buildable and testable independent of Tauri
(see the internal plan), so the UI and `PersonalAssistant`
wiring are validated in a browser before any native shell wraps it. The exact
same build is what `@buildaharness/desktop` wraps — there's no separate
"desktop version" of this package.

## Storage

`App.tsx` checks `isTauri()` (from `@tauri-apps/api/core`) on mount. In a
plain browser, `PersonalAssistant.create()` defaults to IndexedDB/Dexie as
usual. Inside the Tauri desktop shell, it instead builds `FileSystemAdapter`/
`FileSystemExperienceStore` (`@buildaharness/runtime`) over a
`@tauri-apps/plugin-fs`-backed `FsBackend` (`src/tauri-fs-backend.ts`), rooted
at `appLocalDataDir()` — real files instead of a browser database. See
`packages/runtime/README.md`'s "Filesystem-backed storage" section and
`packages/desktop/README.md`.

## Behavior

Renders each `AssistantTurnResult` status distinctly:

- `ok` — a normal assistant reply bubble.
  Nothing about how the turn ran is shown unless you ask, the same as in the CLI. Type
  `/why`, `/layers`, `/sources`, `/steps` or `/plan` in the composer and the answer
  appears under the conversation as plain text. The wording comes from
  `packages/aielia/src/run-explain.ts`, the same module the CLI prints from, so the
  two cannot drift. The commands explain the most recent turn on screen. `/project`,
  `/email` and `/undo-action` work here too. Typing `/` lists these commands; a
  terminal-only command (`/memory`, `/config`, …) is not sent to the model and the chat
  says where the same thing is in the app.
- `needs_approval` — an approve/deny card. Two distinct gates share this one
  status, and the card resumes them differently (T8): the message-level risk
  gate (no `pendingActionId`) just replays the message with
  `{ approved: true }` on approve, and never re-calls `turn()` at all on
  deny (matching `assistant.ts`'s own doc comment for that branch — nothing
  was ever staged, so there's nothing to discard). A staged
  `write_file`/`run_shell_command`/batch-research pause (`pendingActionId`
  set) is different — approve *and* deny both resume with
  `turn(pendingMessage, { approved, pendingActionId })`, since only that
  round trip actually applies or discards the staged action;
  `ChatEntry`'s `approval` kind carries `pendingActionId`/`pendingActionKind`
  through for exactly this. Earlier versions of this card only ever replayed
  the bare message — real for the message-level gate, but silently never
  applied *or* discarded a staged write/shell/batch action.
- `escalated` — a halt banner; the harness needs more information than the
  turn provided and there's nothing to approve.

## The chat screen

- **Chats and projects.** The Chats list holds the saved conversations (search them, delete one, or **Import** one). Click a
  chat's title to rename it. A **project** has a name, instructions and files that go with each of its chats, and its own memory tag.
- **Message box.** **Auto** reads from your message whether it asks for a change; **Just answer** sets no reminder and changes
  nothing. Attach, drop or paste files: text, PDF, Word, and pictures where the model reads them. A message typed while a reply
  is being produced waits in line, or (with the goal tree on) steers the running reply.
- **Model.** The model picker above the messages changes the model without opening Settings.
- **Reminders** that are due show above the chat; **Repeat…** turns one into a routine.
- **Tool servers (MCP).** Settings can add outside MCP servers. Every call is staged for your yes and shows what would be sent,
  unless you marked that tool as only reading. What a server returns is treated as untrusted. Not available with `claude-cli`.

## First-launch setup

On the first launch with nothing configured (no persisted backend/key and no
`VITE_ASSISTANT_*` var pinning one — so hosted/self-hosted builds skip it),
`App.tsx` shows `SetupWizard.tsx` instead of the chat. It is the GUI twin of the CLI's
`first-run.ts` and shares its provider names, key-format checks and live key test
(`provider-setup.ts` in `@buildaharness/aielia`). The user picks a provider, follows the "where do I get a key" steps,
pastes the key (hidden by default, cleaned and format-checked, then verified with a free
read-only call to the provider) and is dropped into chat. "Set up later" skips it for
that launch; the wizard returns until something is configured.

## Settings

The **Settings** tab (`SettingsScreen.tsx`) covers Provider (LLM backend picker + whatever fields that
backend needs, see below), Web Search (enable, Brave API key,
and — browser build only — a Backend picker, see below), Shell (enable,
timeout), Appearance (Theme: System / Dark / Light; System follows
`prefers-color-scheme`), Advanced ("Dangerously skip permissions", which turns
every approval prompt off and puts an "Approvals off" chip in the header),
Limits (session cost and call limits), Plans, Tool servers,
on the Tauri desktop build only Workspace (a
native folder picker, via the Rust `pick_workspace_directory` command in
`packages/desktop/src-tauri`), Reasoning layers (per-layer on/off, see the
aielia README's `/layers` section), Diagnostics (below), Memory and goals, and
Your data (download the conversation; in a browser, delete all data). Saving is deferred:
edits apply when you press Save, not as you type.

The Provider section's backend picker (`llmBackend`) offers `proxy`, `anthropic`,
`openai`, `openrouter`, `deepseek` and `local` (an OpenAI-compatible server of your own, such as Ollama or LM Studio, at the
"Server address"; no key is sent, and in a browser the server must allow the page) — see `App.tsx`'s `createLlmClient`. `claude-cli` is not offered
in the Settings picker on either build; it is selected only through the `ASSISTANT_LLM_BACKEND` env var (aielia CLI, and the desktop app via its `get_env_llm_backend` Tauri command), and then shows read-only. Fields below the
picker change per backend: Proxy URL + Auth token only for `proxy`; a single
masked API key field (plus a storage note: a plaintext-storage warning in the browser build, a short
"stored in your OS keychain" line on desktop) for `anthropic`/`openai`/`openrouter`/`deepseek`. A free-text Model field is always
shown, with a backend-specific placeholder (e.g. `gpt-4o-mini` for `openai`) —
leaving it blank falls through to that backend's own hardcoded default rather
than writing a value into the form.

`createLlmClient` (`App.tsx`) is shared between the plain-browser and desktop
build paths, so both can use the backends the picker offers, and the four direct-API ones (`anthropic`/`openai`/`openrouter`/`deepseek`)
are plain `fetch()` calls to the provider, made the same way on both surfaces.
(On desktop the webview's CSP, `packages/desktop/src-tauri/tauri.conf.json`, governs
which origins that `fetch()` may reach; see `packages/desktop/README.md`.)

Settings persist through a `ConfigStore` (`@buildaharness/aielia`'s
shared `AssistantConfig`/`resolveConfig`) — `browser-config-store.ts`
(`localStorage`) in a plain browser, `tauri-config-store.ts` (the same
`FileSystemAdapter` already used for transcripts, under a `config`
namespace) on desktop. Build-time `VITE_ASSISTANT_*` vars still win
over whatever's persisted (`PROXY_URL`, `PROXY_TOKEN`, `MODEL`, `ONE_LOOP`, `ASK_MODE`,
`PLAN_MODE`, `ENABLE_WEB`, `WEB_BACKEND`, `GOAL_GRAPH`, `GOAL_GRAPH_SUGGEST`,
`PLAN_GRAPH`, `LAYER_POLICY`, `MEMORY_WRITE_MODE`, `LOCAL_URL` — see `browser-config.ts`; a
pinned field shows read-only in Settings) so an existing deployed
build with those baked in behaves exactly as before; Settings only changes
the default that applies when none of those are set. Saving tears down and
recreates the `PersonalAssistant` instance so a change applies to the very
next turn, no reload needed.

`enableWeb`/`braveApiKey` *are* wired (`App.tsx`'s
`createWebTools()` — see its doc comment) — turning `enableWeb` on really
does register working `web_search`/`fetch_url` tools, not a no-op. On
desktop it works end-to-end unconditionally (Tauri's
Rust-side fetch (`tauri-http.ts`) has no browser CORS restriction and a
real DNS resolver backs the SSRF guard) — the Settings screen's Backend
picker doesn't even appear there, since desktop always uses this path
regardless of it.

In a plain browser tab, a second config field, `webBackend`, picks which
HTTP path `web_search`/`fetch_url` take (`'direct'` vs `'proxy'`, surfaced
in Settings as "Direct (desktop only)" / "Via proxy (works in the
browser)"):

- **`'direct'`** (the default for a fresh browser install, so nothing
  silently starts calling a proxy that isn't configured) calls Brave's
  endpoint and the target URL straight from this tab. Most of those
  endpoints aren't CORS-enabled for arbitrary origins, so the call fails
  with a `fetch` error — caught by `assistant.ts`'s tool dispatch and
  reported to the model as an ordinary tool error, not a crash, so the turn
  still completes, but search/fetch mostly won't work. Settings shows this
  caveat inline when `'direct'` is selected in the browser build.
- **`'proxy'`** (see the internal plan) routes
  both tools through a running `@buildaharness/proxy` instance's
  `/web/search`, `/web/fetch`, and `/web/grant` endpoints instead of calling
  Brave/the target URL directly — sidestepping the CORS problem
  entirely, since the browser only ever talks to the proxy, which it
  already trusts for `/llm/chat` (`config.proxyUrl` + the same bearer
  `authToken`). The proxy does the real DNS-checked SSRF guarding; the
  Brave-key field in Settings stays visible and its value is sent fresh
  with each `/web/search` call (never stored on the proxy) alongside a
  one-line note that search/fetch route through the configured proxy URL.
  Point `proxyUrl` at a local `@buildaharness/proxy` (see that package's
  README) to try this in dev.

`enableShell` *is* wired on the desktop build (Tauri's
`run_shell_command` command, gated the same way the CLI gates it) — see
`packages/desktop/README.md`'s Shell section; it remains a no-op in a plain
browser tab, which has no way to execute anything at all. Secrets
(`authToken`, `apiKey`, `braveApiKey`) are stored in plaintext (`localStorage`) in the browser build, same trust boundary as the CLI's `config.json`
(which the CLI writes with mode `0600` inside a `0700` directory). On the desktop build they go to the OS keychain and stay in Rust: the page can
store or delete one and learns only whether it is set, and the Rust `http_request` command adds it to requests for its own destination. A key an earlier
version left in the settings file is moved to the keychain on first load (see `packages/desktop/README.md`). On the desktop build a staged write, command
or undo is also confirmed in a system dialog, after the approval card (the Rust side owns the staged action).
`apiKey` is a real Anthropic/OpenAI/OpenRouter/DeepSeek
provider key rather than a self-hosted proxy token, so that plaintext-storage
tradeoff is materially bigger here than for `authToken` in the browser build — the Settings screen
says so next to the field. In a browser you can lock the saved keys with a passphrase
("Lock saved keys with a passphrase…" under Provider); they are then stored encrypted.

## Session actions & Diagnostics

The header has **New chat**, **Undo** and, when plan graph is on, **Plan graph**. The tabs are Chats, Memory, Goals and
Settings. These are the GUI equivalents of the CLI's commands:

- **New chat** — starts a fresh conversation; the earlier one stays in the Chats list (delete it there).
- **Undo** — removes the last exchange from conversation history
  (`PersonalAssistant.undoLastTurn()`), adjusting the visible message list to
  match: a completed turn drops both bubbles, a still-pending approval card
  drops just that one. It never reverses a file or command effect (see `/undo-action`).
- **Memory** — opens `components/MemoryPanel.tsx`, which drives the same
  `PersonalAssistant` memory methods as the CLI's `/memory` subcommands:
  confirm/reject pending facts, forget (optionally `erase`), the audit history
  with undo, the archive, and consolidation proposals and episodic digests when
  those writers are on.
- **Goals** — the goal tree (`/goals`).
- **Search** — opens a full-screen search panel (`components/SearchPanel.tsx`)
  over `PersonalAssistant.searchTranscript()`, the same cross-session,
  relevance-ranked search the CLI's `/search <query>` uses (not limited to the
  current session — see that method's own doc comment in `assistant.ts`).
  Clicking a result expands it in place to the full, untruncated message —
  this app has no multi-session picker anywhere yet, so "jump to the match"
  means "reveal its full content", not "switch to that session's live chat
  view". Matched query terms are highlighted (`<mark>`) for sighted users; the
  result row's accessible name is a separate plain-text `aria-label` rather
  than computed from that highlighted markup, since the accname
  name-from-content algorithm silently drops whitespace at each text/element
  boundary otherwise (verified while writing this feature's tests).

`SettingsScreen.tsx` has a **Diagnostics** section (below Shell, above the
Save/Cancel footer) — the GUI equivalents of `/status` (transcript length),
`/memory`, `/cost`, and `/doctor`. Populated once, when Settings opens (not
kept live — Settings and the chat view are mutually exclusive, so there's no
risk of it going stale while both are visible), and rendered with the exact
same formatters (`formatMemorySummary`/`formatCostSummary`/`formatDoctorReport`
from `@buildaharness/aielia`) the CLI's `/memory`/`/cost`/`/doctor`
use, so the two front ends never drift into two descriptions of the same
facts. Health checks are platform-specific (`src/gui-doctor-checks.ts`): a
plain browser checks proxy reachability via `fetch`; the Tauri desktop build
checks the `claude` binary (a new `check_claude_available` Rust command),
workspace configuration, and data-dir writability instead, since desktop has
no proxy to check.

Cost estimation follows the CLI's `/cost`: every backend, including `proxy`
and the four direct-API ones, gets the same static-table estimate
(`estimateCostUsd`, from `model-pricing.ts`). This is keyed off
`config.llmBackend` directly, not `isTauri()` — see `App.tsx`'s
`withCostEstimate`. See the aielia README's
"`/cost` and real vs. estimated dollar figures" section for the full
explanation.

## Saving and importing

Every app saves its text as **PDF** (through the print dialog, where you choose "Save as PDF"), **Word** (`.docx`), a **web
page** (`.html`) or **Markdown**. In the desktop app a system save dialog asks where the file goes.

| Screen | What you can save | What you can import |
|---|---|---|
| Chat | the conversation (Settings → Your data → Download this conversation); the memory (Memory → ⋯ → Save as …, or **Export memory** for the JSON file that can be imported) | a conversation saved as Markdown, including the CLI's `/export` (Chats → Import), as a new chat; a memory export (Memory → ⋯ → Import memory), shown and confirmed before anything is kept |
| Write | the article (also "Copy formatted", or an Aielia backup `.json` of everything; sources as footnotes if it has any) | a Markdown, text, HTML, Word, PDF (text only) or backup file |
| Email | a conversation, the To do list, or a message from an opened mail file | **Open a mail file** (`.eml` or `.mbox`, up to 50 MB): read on screen only, not added to a mailbox or given to the AI |
| Plan | the plan as a document; Markdown outline, JSON, CSV, calendar (`.ics`) | a Markdown outline or JSON plan |
| Routines | a routine or all of them as a document; the JSON export | a JSON export (imported routines arrive switched off) |

A conversation import takes at most 2 000 messages; a memory import at most 500 facts and 500 reminders. In Chat, what you
already have is left as it was.

## When something goes wrong

A failed model call shows in the chat in plain words (a refused key, a busy or unreachable service, a reached spending
limit) with **Retry** where trying again can help. If the message never reached the model, it goes back in the message box.
A message with no reply (cut off by a reload, failed, stopped or still waiting) is kept, to send again or remove. When the
browser's storage is full or blocked, the app says so instead of reporting something as saved.

While a reply is being produced the composer shows a **Stop** button that
aborts the turn (a "Stopped" marker is left in the transcript); it is not
offered while a staged action is being resumed.

Rendered replies never auto-load images: a markdown `![alt](url)` is shown as
inert text (`[image not loaded: alt (url)]`), since an auto-loading `<img>` in
text echoed from a fetched page or file could leak conversation data through
its URL. Links open in a new tab with `noopener noreferrer nofollow`.

## Usage

```bash
cp packages/chat-ui/.env.example packages/chat-ui/.env.local
# fill in VITE_ASSISTANT_PROXY_URL (default http://localhost:8787) / VITE_ASSISTANT_PROXY_TOKEN / VITE_ASSISTANT_MODEL (see packages/proxy)

npm run dev --workspace=packages/chat-ui
```

## Commands

```bash
npm run build --workspace=packages/chat-ui
npm test --workspace=packages/chat-ui
npm run typecheck --workspace=packages/chat-ui
```

## Aielia Write (`/write`)

A second page in this package: writing an article with Aielia beside it. It has its own entry (`write/index.html`) and build config (`vite.write.config.ts`); the sources are shared with the chat app, and the `/chat` build is not touched.

```bash
npm run dev:write --workspace=packages/chat-ui     # http://localhost:3011
CHAT_UI_BASE=/write/ npm run build:write --workspace=packages/chat-ui   # output: dist-write/
```

- **Own key:** like `/chat`, the visitor brings an Anthropic, OpenAI, OpenRouter or DeepSeek key. It is kept in this browser (localStorage); articles are kept in IndexedDB (`aielia-write`).
- **What it does:** the text is ordinary Markdown. The page tracks sections, claims and their sources, reviewer comments you paste into the chat, and corrections you state ("the re-run gives 41 ms"). The assistant changes the text only as suggestions you accept. Publishing is always allowed and freezes a dated snapshot that records what was still open.
- **Settings tab:** remember comments and corrections from chat (on), check by itself after you stop typing (off), and a spending cap in dollars: no new model call starts once it is reached.
- **Shared code:** everything that is not rendering lives in `packages/aielia/src/writer/` (exported from `@buildaharness/aielia`). Design: `plans/aielia_write_plan.html` and `plans/aielia_write_article_model_plan.html` (private repo).
- **Deploy:** `.github/workflows/deploy-write.yml` publishes to `myaielia.com/write`, on a push to main that touches the packages it is built from, or by hand.

## Aielia Email (in development)

A third screen over the same assistant: review, to-dos, rules and filing for a mailbox, with sending and moving staged
for approval. It has its own entry (`email/index.html`) and build config (`vite.email.config.ts`); the sources are in
`src/email/`, and what is not rendering lives in `@buildaharness/aielia` and `@buildaharness/runtime/mail`.

```bash
npm run dev:email --workspace=packages/chat-ui     # http://localhost:3012
npm run build:email --workspace=packages/chat-ui   # output: dist-email/
```

- **Desktop app:** connects to mail already on a Mac (Apple Mail, read-only) or to a provider over IMAP with an app password.
- **Web page:** opens a sample mailbox with invented mail; connecting a real account there is not wired up yet.
- **Mail files:** "Open a mail file" reads a `.eml` or `.mbox` file (see "Saving and importing").
- **Deploy:** `.github/workflows/deploy-email.yml` publishes to `email.myaielia.com`, on a push to main that touches the packages it is built from, or by hand.

## Aielia Plan (in development)

A further screen: a plan of tasks with Aielia beside it. It has its own entry (`plan/index.html`) and build config (`vite.plan.config.ts`); the sources are in `src/planner/`, and what is not rendering lives in `@buildaharness/aielia` and `@buildaharness/runtime`.

```bash
npm run dev:plan --workspace=packages/chat-ui     # http://localhost:3013
npm run build:plan --workspace=packages/chat-ui   # output: dist-plan/
```

- **What it does:** a tree of tasks with dependencies, seen as an outline, a timeline or a dependency graph; working-day dates, ready tasks and the critical path; versions, undo, import (Markdown, JSON) and export (PDF, Word, web page, Markdown, JSON, CSV, calendar). By chat, Aielia drafts, changes and reviews the plan; larger changes are previewed before they are applied.
- **Own key and storage:** its own connection and spending cap, started from a copy of the chat page's connection when there is one. Plans are kept in IndexedDB (`aielia-plan`). With no key and no plans it opens a sample plan; editing by hand needs no key.
- **Screens:** on a phone one pane shows at a time and the graph is read-only. The desktop app offers Plan in its drop-down.
- **Deploy:** `.github/workflows/deploy-plan.yml` publishes to `myaielia.com/plan`, on a push to main that touches the packages it is built from, or by hand.
- **Browser spec:** `e2e/planner.spec.ts` runs the real page over scripted model calls (no key).

## Aielia Routines (in development)

A further screen: tasks that run on a schedule, each a fixed list of steps (fetch a page, search, read mail, ask a model, draft or send an email, notify, save a note). It has its own entry (`routines/index.html`) and build config (`vite.routines.config.ts`); the sources are in `src/routines/`, and what is not rendering lives in `@buildaharness/aielia` and `@buildaharness/runtime`.

```bash
npm run dev:routines --workspace=packages/chat-ui     # http://localhost:3014
npm run build:routines --workspace=packages/chat-ui   # output: dist-routines/
```

**What runs where, and what happens when the computer is off**

| Where | Runs on schedule | Reads mail |
|---|---|---|
| `aielia routines daemon` (command line) | yes, while it is running | no |
| Desktop app | yes, while it is running (tried on no real desktop yet) | yes, over the IMAP account set up on the Email screen |
| Web page | no: a closed tab cannot run anything | no |

On the web page a routine whose steps read a page, search or read mail can still be tried: paste what each would have read, and the other steps run on it. Nothing is sent, and the test shows the whole email it would ask to send.

- Nothing runs while the computer is off or asleep, or while both the daemon and the desktop app are stopped. There is no hosted runner.
- While a routine is on, closing the desktop window keeps the app running behind a tray (menu bar) icon; "Quit" in its menu stops it. Start at login is off unless ticked on the Routines screen. A system notification is shown for a notify step, a failed run and a run that waits for your yes.
- When the daemon or the app is next running, a routine that missed one or more times runs once (the latest only), or not at all if it is set to skip; a skipped time is recorded as missed. There is never a backlog.
- A run waiting for approval stays stored. The approval expires after 7 days. A run that falls due while one is waiting is recorded as skipped.
- A run cut off while sending is marked as maybe sent and is never sent again by itself. Check before doing anything.
- A routine that fails three runs in a row is switched off and says why.

**Safety and data**

- At run time a model cannot add steps, call tools, or choose an address or recipient. Email waits for approval unless you allow one routine to send to named recipients; changing its steps or recipients withdraws that.
- Desktop and command line share the files in `~/.buildaharness/personal-assistant/routines`. Run records can hold page and mail text and are kept for 90 days, at most 200 for each routine.
- The web page keeps its own routines, records and key in the browser and cannot see the computer's; move a routine with export and `aielia routines import`.
- What is sent: page addresses to those sites and search words to the search service (command line and desktop), model step input and chat to your model provider, mail to your mail account. Editing by hand sends nothing. See the [Privacy Policy](https://myaielia.com/privacy.html).
- **Browser spec:** `e2e/routines.spec.ts` runs the real page over scripted model calls (no key).
- **Deploy:** `.github/workflows/deploy-routines.yml` publishes to `myaielia.com/routines`, on a push to main that touches the packages it is built from, or by hand.

## Plan graph (optional)

With `VITE_ASSISTANT_PLAN_GRAPH=enabled` (or `planGraphMode` in settings), a plan shows a "Plan graph" header button, a "View as graph" link under its checklist and on the approval card. It opens a read-only dependency graph in a sandboxed right-hand drawer (full-screen toggle, "Export HTML snapshot"). Off by default: no button, no asset loaded. Status mapping and the terminal equivalent: `docs/plan-visualization.md`.

## Browser end-to-end tests (Playwright)

`npm test` here is jsdom-only, and `App.test.tsx` module-mocks `PersonalAssistant`
entirely — so it never exercises the real `PersonalAssistant.create()` path through
a real bundle. The `e2e/` suite closes that gap: it drives the actual Vite
production-shape build (`VITE_E2E=1`, served by `vite preview`) in headless
Chromium, with a scripted `ILLMClient` and an in-memory `FsBackend` injected
through the B1 test seam (`src/e2e/e2e-runtime.ts`, `src/assistant-test-hooks.ts` —
both compiled out of any non-E2E build, since `import.meta.env.VITE_E2E` folds to
`false`). `e2e/parity.spec.ts` is the flag OFF-vs-ON parity matrix (benign turn,
gated read-only tool call, staged `write_file` approve, staged `write_file` deny,
failing tool call, escalation) run under both `oneLoopMode` states against a
**single** build — B1 made `oneLoopMode` a runtime value, so `e2e/fixtures.ts`
sets it per test via `addInitScript`.

`e2e/write-engagement.spec.ts` is the Aielia Write layout and progress spec. It drives the real `WriteApp` over scripted model calls (the page in
`e2e/write-scripted/`, served on :4174 by `vite.write-scripted.config.ts`; no key needed) and checks what jsdom cannot see: the page header and the
chat box keep their layout (a new CSS class once reused the header's class name and passed every jsdom test), the working block shows its steps and
clears, the changed passage is lit, Stop ends a check between claims, and nothing overflows on a phone or animates under reduced motion. Run it
with `npx playwright test e2e/write-engagement.spec.ts`.

**On a dev machine or in CI:**

```bash
npm run test:e2e --workspace=packages/chat-ui   # playwright test — needs Chromium
```

Playwright manages its own browser binary; first run needs
`npx playwright install --with-deps chromium`. The `webServer` block in
`playwright.config.ts` does the `build:e2e` + `preview:e2e` itself, so there is no
separate build step. CI runs this via `.github/workflows/browser-e2e.yml`
(phase B4) on PRs touching `packages/chat-ui|aielia|harness|runtime`, and on
manual dispatch (the nightly cron was removed).

**This dev container cannot run `test:e2e`.** Per the repo's internal developer notes: `$DISPLAY`
is empty, there is no `Xvfb`/`xvfb-run`, system Firefox is a broken snap and there
is no Chromium/Chrome. The only assistant-behaviour checks runnable in-sandbox are
the B1 seam's jsdom tests — `src/App.e2e-seam.test.tsx` and
`src/assistant-test-hooks.test.ts` — which verify the injection seam itself but not
a real browser. See the internal plan for the full rationale.

## Languages

Being added (German, Spanish, French, Portuguese, Russian, Chinese, Japanese, Arabic). The app has English only so far.

- Text people read goes through `createTranslator` from `@buildaharness/runtime/i18n`; prompts sent to the model stay English.
- `src/shared-ui/language.ts` picks the language: the person's own choice, else the system's, else English. A language is listed in `AVAILABLE_LANGUAGES` together with its catalog.
- Styles say start and end, not left and right, because Arabic reads right to left. `src/direction-neutral.test.ts` fails when a file gains a line that names a side.
