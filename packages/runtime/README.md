# @buildaharness/runtime

Framework-agnostic client-side executor for FlowSpec-authored flows, plus the
concrete storage and LLM-client implementations `@buildaharness/harness` and
`@buildaharness/aielia` are built on. Runs in the browser or Node.

## Start here

Parts for apps that act: approval before a change, undo, spending caps and untrusted-text handling.

```bash
npm install @buildaharness/runtime
```

Save this as `first.mjs` and run `node first.mjs` (Node 20 or newer, no key needed):

```js
import { createApprovals, memoryStore } from '@buildaharness/runtime/approval'

// your dangerous tool (a stub here)
const sendEmail = async ({ to, body }) => console.log('  (stub) sent to', to)

const approvals = createApprovals({
  store: memoryStore(),
  kinds: {
    send_email: {
      parse: (raw) => raw,
      preview: async (p) => ({
        shown: { summary: `Send to ${p.to}`, details: p.body, reversible: false },
        basis: null,
      }),
      apply: sendEmail,
    },
  },
})

// where your agent called sendEmail, it now stages the call
const pending = await approvals.stage('send_email', { to: 'a@example.com', body: 'Hello' })
console.log('show the person:', pending.shown.summary)

const show = (label, r) => console.log(label, r.status, r.reason ?? '')
show('wrong fingerprint:', await approvals.approve(pending.id, 'not-what-was-shown'))
show('right fingerprint:', await approvals.approve(pending.id, pending.fingerprint))
show('same one again:   ', await approvals.approve(pending.id, pending.fingerprint))
```

It prints:

```
show the person: Send to a@example.com
wrong fingerprint: refused changed
  (stub) sent to a@example.com
right fingerprint: applied 
same one again:    refused unknown
```

The fingerprint covers the action's kind, its payload, `basis` and what was shown (summary, details, warnings,
reversibility and items): put into `basis` any outside state that must not change between the question and the yes, and
keep the preview's words stable (no clock or random id), or it can never be approved. (Before 0.5.3 it covered
kind, payload and `basis` only.)

[Developer guide](https://buildaharness.com/build) · [Part catalogue](https://buildaharness.com/parts) ·
[Examples for LangGraph.js, Vercel AI SDK, Mastra and MCP](https://github.com/3IVIS/buildaharness/tree/main/examples/approval) ·
[Source](https://github.com/3IVIS/buildaharness). Public alpha.

## With the Vercel AI SDK

`@buildaharness/runtime/ai-sdk` connects approvals to the SDK's own approval flow. `ai` 7 is an optional peer dependency.

```ts
import { createToolApprovals, spendCap } from '@buildaharness/runtime/ai-sdk'

const gate = createToolApprovals(approvals, { refund: 'refund' })   // tool name -> approval kind; one per conversation
const tools = { refund: tool({ description: 'Refund an order', inputSchema, execute: gate.execute('refund') }) }

const result = await generateText({ model, messages, tools, toolApproval: gate.toolApproval })
const [call] = await gate.hold(result.content)                      // show call.pending.shown to the person
const answer = await gate.respond(call, true)                       // add { role: 'tool', content: [answer] } and call again
```

`execute` applies what was held and nothing else: a replayed approval, a changed order, an approval after a restart, or a call
from a subagent nobody was asked about is refused. Do not accept `approved` from a client you have not authenticated.

`wrapLanguageModel({ model, middleware: spendCap({ meter, getCapUsd }) })` starts no model call once the cap is reached, for
`generateText` and `streamText`. A stream abandoned before its end is not counted.

## What the safety parts guarantee, and where they stop

**Approval.** An approval runs at most once, and only what was fingerprinted. `fileWriteKind` checks the file again just
before writing, and two approvals for one file take turns (also when one names it through a link). That last part holds
within one process: pass `fileWriteKind` a `lock` (`createFileLock`, `webLocksClaim`) to cover other tabs or processes.
Another program that edits a file in the instant between the check and the write is not seen.

**Spending cap** (`withSpendCap`, `createCappedClient`). No call starts once the cap is reached. A call already running is
not cut short, so the total can end above the cap. Before a call starts, room is held for it (the size of the request plus
`maxTokens`, or 4096, and at least the dearest call so far); calls run side by side only when all of them fit, and
otherwise wait. The overshoot is therefore what running calls cost beyond what was held for them. A call that runs tools
for the model (`onToolExecute`) does not make the calls its tools make wait. A call that throws before reporting anything
is not counted, although a provider may bill it. Prices come from a table that can be out of date.
The total is added to the stored one, and after a failed save no further capped call starts until saving works (an amount
never saved is lost if the process ends). Across tabs the browser's Web Locks are used. **Separate Node processes on one
store need `SpendStore.withLock`**: without it two saves at the same moment can lose one, and calls running in different
processes or tabs do not hold room against each other.

**Undo** covers the text of files, up to 1 MB each and 2000 files. A command's other changes are listed as not undoable,
not undone: ignored files and folders, `.git`, `node_modules`, `build` and the like, binary and large files, permission
changes, and empty folders made or removed. A folder with more than 2000 entries (or a large file on a backend without file
times) is listed as not tracked. Links that point inside the workspace are treated as the files they lead to, and folders a
command creates can be left behind, empty. Ownership, extended attributes, effects outside the workspace (network,
processes) and a truncated walk (nothing is offered then) are not undone. Permissions of a removed file come back only
where the backend has `chmod`. An unfinished change left by a stopped process can be undone at once if all of it was
written, and otherwise after ten minutes (`abandonedAfterMs`). The log holds earlier file contents.

**Outside text.** `wrapUntrusted` marks text as data and neutralises its own closing tag, including spellings with
invisible or full-width characters (not look-alike letters from other alphabets). It is a signal to the model, not a
barrier: a model can still follow instructions inside it. Nothing is wrapped by itself; the app wraps what it reads.

## FlowSpec execution

`FlowRuntime` walks a `FlowGraph` (nodes + edges from a canvas-authored
`FlowSpec`) node by node, dispatching each to the executor registered for its
`type` (`input`, `llm_call`, `transform`, `condition`, `memory_read`,
`memory_write`, `tool_invoke`, `hitl_breakpoint`, `agent_role`, `agent_debate`,
`parallel_fork`/`parallel_join`, `subgraph`, `output`, ...).

```ts
import { FlowRuntime, createExecutionContext, LLMClient } from '@buildaharness/runtime'

const runtime = new FlowRuntime()
const context = createExecutionContext({
  llmClient: new LLMClient({ proxyUrl, authToken }),
})

const finalState = await runtime.execute(flowSpec, { userInput: 'hello' }, context)
```

`createExecutionContext` wires up sensible defaults (a `ToolRegistry` seeded
with `BUILT_IN_TOOLS`, an `EventBus`, an `AbortController`) and accepts
overrides — `memoryAdapters`, `functions`, `retryConfig`, `agents`, etc. — for
anything a flow needs. Subscribe to `context.eventBus` for `node:start`,
`node:complete`, `node:error`, and token-stream events to drive a live UI.

### Durable runs and breakpoints

With `checkpoint: { store, runId }` a run is stored as it goes, and `resumeRun` carries it on in another process. A step
that may have been having its effects when the process died is not run again unless the caller says so.

- `breakpoints: 'suspend'`: a `hitl_breakpoint` stores the run as `paused` (with what is asked, under `paused`) and
  `execute` throws `FlowPausedError`. Carry on with `resumeRun(spec, context, { answers: { [path]: payload } })`.
  A breakpoint's `timeout_seconds` counts from when it was first reached. The default, `'wait'`, waits in the process
  for `runtime.resume`.
- `checkpoint.claim(runId)`: an optional port that takes the run across processes (a lock file, a database row) and
  returns its release, or `null` when another holds it. Without it only one process is guarded.
- Stop (`context.abortController.abort()`) takes effect between steps and in steps that honour the signal; a run time
  limit is a `budget` with `timeMs`. A `trace` sink gets one record per node run.

`@buildaharness/react`'s `useHarness()` hook wraps this class for React apps;
use `FlowRuntime` directly for anything else (a CLI, a worker, a test harness).

## Memory adapters

Every `memory_read`/`memory_write` node in a flow resolves to a `MemoryAdapter`
(`get`/`set`/`search`/`delete`) registered under a `store_id`. `FlowRuntime`
auto-creates an `InMemoryAdapter` for any `in_memory`-backed store declared in
`spec.memory_stores` that the caller hasn't already registered.

| Adapter | Backing store | Use when |
|---|---|---|
| `InMemoryAdapter` | A `Map`, scoped by `global`/`thread`/`resource` | Node, tests, or anything that doesn't need to survive a reload |
| `IndexedDBAdapter` | IndexedDB via Dexie | Browser data that should survive a page reload. Falls back to an in-memory `Map` outside a browser (Node/tests) — it self-detects `typeof indexedDB` and logs a warning when it falls back. |
| `FileSystemAdapter` | Real files, one JSON file per key | Node (CLI) or Tauri (desktop app) data that should survive a restart — see "Filesystem-backed storage" below. |

```ts
import { IndexedDBAdapter } from '@buildaharness/runtime'

const memory = new IndexedDBAdapter({ namespace: 'my-app' })
await memory.set('preferences', { theme: 'dark' })
await memory.get('preferences') // { theme: 'dark' }
```

`search(query, topK, minScore)` on all three adapters is a linear scan with
keyword scoring (`src/memory/scoring.ts`): a case-insensitive substring match
of the query against the value's leaf content (key names are skipped) scores
`1.0`; otherwise the score is the fraction of the query's non-stopword tokens
found in the value, capped at `0.95`. Results are sorted by score and cut to
`topK`. It is a keyword match, not semantic search — fine for small stores; if
you need real semantic recall over a large memory store, that's not
implemented here yet.

### On persistence: IndexedDB is not permanent

`IndexedDBAdapter` and `DexieExperienceStore` both call
`requestPersistentStorage()` (wrapping `navigator.storage.persist()`) as soon
as they touch real IndexedDB, so the origin is exempted from browsers'
automatic eviction-under-disk-pressure policies where the browser grants it.
This is a best-effort improvement, not a guarantee — it doesn't survive the
user manually clearing site data, doesn't sync across devices/browsers, and
grant behavior varies (Chrome grants liberally for engaged origins; Firefox
prompts; Safari's support is limited). It's safe to call from Node/tests —
`requestPersistentStorage()` resolves to `false` immediately when
`navigator.storage` isn't available, and never throws.

### Filesystem-backed storage

`FileSystemAdapter implements MemoryAdapter` and `FileSystemExperienceStore
implements ExperienceStore` (the latter using the same sync-wrapper pattern as
`DexieExperienceStore` above — an in-memory store is the real synchronous
source of truth, persisted to disk in the background after every mutation)
give real, restart-surviving storage to code that isn't running in a browser:
the CLI (`@buildaharness/aielia`) and the Tauri desktop app
(`@buildaharness/desktop`, via `@buildaharness/chat-ui`).

Neither class imports a filesystem API directly. Both take an injected
`FsBackend`:

```ts
export interface FsBackend {
  readTextFile(path: string): Promise<string | undefined>  // undefined if missing, not a throw
  writeTextFile(path: string, contents: string): Promise<void>
  removeFile(path: string): Promise<void>                  // no-op if missing
  mkdir(path: string): Promise<void>                        // recursive, no-op if it exists
  readDir(path: string): Promise<string[]>                  // file names only
  // Optional — implemented only by backends on a real filesystem; callers degrade without them
  realpath?(path: string): Promise<string>                  // canonical path (symlink detection)
  stat?(path: string): Promise<{ isDirectory: boolean; size: number } | undefined>
  rename?(from: string, to: string): Promise<void>         // enables atomic write-tmp-then-rename
}
```

That's what let both classes ship here without this package ever depending on
`@tauri-apps/plugin-fs` or Node's `fs` — the concrete backends live at the
edges instead, each unreachable from the other's build so neither leaks into
a bundle that doesn't need it:

- `node:fs/promises` backend: `@buildaharness/app-node`'s `nodeFsBackend`, imported only by Node callers such as Aielia's `cli.ts` (never re-exported from its `index.ts`, so chat-ui's browser bundle never sees a Node builtin).
- `@tauri-apps/plugin-fs` backend: `packages/chat-ui/src/tauri-fs-backend.ts`, dynamically imported only when `isTauri()` (so a plain browser build never loads it).

```ts
import { FileSystemAdapter, FileSystemExperienceStore } from '@buildaharness/runtime'

const memory = new FileSystemAdapter({ backend, baseDir, namespace: 'transcripts' })
const experienceStore = await FileSystemExperienceStore.create({ backend, baseDir, namespace: 'experience' })
```

## LLM client

`LLMClient` implements `ILLMClient` (`callChat` streaming, `callChatSync`,
`callChatStructured` with tool calls) against `@buildaharness/proxy`'s
`/llm/chat` endpoint, so API keys never reach the browser. Two other
`ILLMClient` implementations talk to a provider directly with a user-supplied
key (used by the `anthropic` / OpenAI-compatible backends in chat-ui and the
CLI): `AnthropicLLMClient({ apiKey })` and
`OpenAICompatibleLLMClient({ apiKey, baseUrl, defaultModel, extraHeaders? })`,
with `OPENAI_BASE_URL` / `OPENROUTER_BASE_URL` / `DEEPSEEK_BASE_URL` and the matching default-model
constants exported (`getDefaultModel`-style picks live in `model-defaults.ts`). `LLMClient`, `AnthropicLLMClient` and
`OpenAICompatibleLLMClient` all accept an optional `fetchImpl` (default: the global
`fetch`); the desktop app passes one made by its Rust side, because its webview CSP
blocks the global `fetch` to remote hosts.

```ts
import { LLMClient } from '@buildaharness/runtime'

const llm = new LLMClient({ proxyUrl: 'https://proxy.example.com', authToken })
const reply = await llm.callChatSync([{ role: 'user', content: 'hi' }])
```

### Harness nodes (`harnessNodes`)

The harness canvas node types (`gather_evidence`, `update_world_model`, `control_state`, `verification_gate`,
`recovery_node`, ... and `process_concept`) are pass-through stubs by default: they emit their lifecycle events and
change nothing. Set `harnessNodes: 'execute'` in `createExecutionContext` to run the TypeScript node functions of
`@buildaharness/harness` instead, on one harness state per run (`harnessInputKey` is the flow's
`harness_meta.input_key`). The model call of `infer_beliefs` uses the context's `llmClient`. This is off by default
because it changes what a browser-run harness flow does; the harness state is in memory, so a resumed run starts a new
one and gets its world model back from `world_model_state` in the flow state.

## Cross-run learning (DexieExperienceStore)

`@buildaharness/harness`'s `ExperienceStore` interface is fully synchronous
(it's called mid-loop by `HarnessRuntime`), but IndexedDB has no synchronous
API. `DexieExperienceStore` bridges the two: it wraps an
`InMemoryExperienceStore` as the synchronous source of truth and persists a
snapshot to Dexie in the background after every mutation, so learning survives
a page reload instead of resetting every session. A storage failure is
swallowed rather than breaking a run, matching the harness's own
"unavailable store degrades to a silent no-op" contract.

```ts
import { DexieExperienceStore } from '@buildaharness/runtime'
import { HarnessRuntime } from '@buildaharness/harness'

const experienceStore = await DexieExperienceStore.create({ namespace: 'my-app' })
const outcome = await new HarnessRuntime().run(objective, successCriteria, { experienceStore, /* ... */ })
```

## Package structure

| Path | Contents |
|---|---|
| `src/runtime.ts` | `FlowRuntime` — the FlowSpec node-graph executor |
| `src/graph.ts`, `state.ts` | `FlowGraph` (topology) and `FlowState` (schema-validated run state) |
| `src/context.ts` | `createExecutionContext`, `ToolRegistry`, `ExecutionContext` type |
| `src/executors/` | One executor per FlowSpec node type |
| `src/memory/` | `InMemoryAdapter`, `IndexedDBAdapter`, `FileSystemAdapter`, `FsBackend` |
| `src/experience-store/` | `DexieExperienceStore`, `FileSystemExperienceStore` |
| `src/llm-client.ts`, `anthropic-client.ts`, `openai-compatible-client.ts` | `LLMClient` / `ILLMClient`, `AnthropicLLMClient`, `OpenAICompatibleLLMClient` |
| `src/reminders/` | `InMemoryReminderStore` and the `ReminderStore` interface |
| `src/events.ts` | `EventBus` + runtime event types |
| `src/tools/` | `BUILT_IN_TOOLS`, tool registry |
| `src/parts/tool-control-plane.ts` | `createTurnControlPlaneState`, `recordToolOutcome`, `toolManifestFromDesign` and `toolDefinitionFromDesign` / `declaredToolDefinition` / `declaredToolNames` (part `tool_control_plane`): the live control state of a turn, and the definitions the model is offered, built from a design's `tools` section |
| `src/mail/mail-workbench.ts` | `MailWorkbench<D>` (part `mail_workbench`): catch up, senders, spam, filing, rule proposals, to-do, ask and draft as one object over a provider and a synced cache. Ports: the read-only tool runner (`WorkbenchReadTools`) and the reply drafter (`WorkbenchPorts.draft`); the draft type `D` is the host's |
| `src/mail/mail-rules-apply.ts` | `applyRulesToNewMailWith`, `previewRuleOnExistingWith`, `rescanFiled` (part `mail_rules_apply`); the organising call with its tool policy is the `RunOrganise` port |
| `src/mail/mail-app.ts` | `createMailboxEmailAppWith`, `EMAIL_ACTION_INPUTS`, the approval kinds (part `mail_app`): Email behind the shared app interface; moving mail is staged and only `resolve` runs it |
| `src/mail/mail-todo-view.ts` | `smartFolders`, `folderGroups`, `reasonFor`, `dropCorrection` (part `mail_todo_view`) |
| `src/mail/testkit/offline-session.ts` | `OfflineMailSession<D>` and the sample model stand-ins (part `mail_offline_session`): `/email` over the fake provider with no network and no model |

## Entry points

| Import | Contents |
|---|---|
| `@buildaharness/runtime` | the FlowSpec executor, storage, LLM clients, budget and the shared parts |
| `/app` | the app-to-screen interface (`AppInterface`, jobs, decisions) |
| `/approval`, `/changes` | held actions and their approval; the undo log |
| `/ai-sdk` | the same approval, and a spending cap, for tools and models of the Vercel AI SDK 7 |
| `/i18n` | messages in more than one language: catalogs with plural forms, matching the person's language, checks for a translation |
| `/tool-args`, `/tool-server` | model tool arguments checked against a declared input; the tool server a model process calls back |
| `/browser` | the browser's ports for an app: IndexedDB files, a settings store, a session-only key holder, safe upload and export of files |
| `/web` | fetch and search with a pinned address and a size limit |
| `/mail`, `/mail/testkit` | the mail contract, workbench and rules; an offline session and sample stand-ins |
| `/testkit`, `/plan-viewer/testkit` | scripted model and test stores; sample plans for a plan viewer |

## Release notes

**0.6.3** (not yet published): new `/i18n` subpath for messages in more than one language. No export was removed.

**0.6.2**: new `/ai-sdk` subpath: approval and a spending cap for the Vercel AI SDK 7. `ai` is an optional peer dependency. No export was removed.

**0.6.1**: what was forgotten or undone no longer comes back through digests, the memory reviewer, consolidation or the goal tree (new parts for this), and a reminder saved under `claude-cli` is recorded. No export was removed.

**0.6.0** (depends on `@buildaharness/flow-spec` ^2.0.0, `@buildaharness/harness` ^0.5.0). Built on `zod` ^4.6.6, which fixes GHSA-mrhx-c7xc-m3w5. **Breaking for code that shares schemas with it:** pass it zod 4 schemas, and use TypeScript 5.5 or newer. Refusal messages are zod 4's wording.

**0.5.4** (same dependencies). On Windows, existing files in a workspace can be read and written (the containment check accepts backslash paths). Writing into a folder that does not exist creates it. No export was removed.

**0.5.3** (same dependencies as 0.5.2). No export was removed. **Behaviour change in approval:** the fingerprint now also covers what was shown (`summary`,
`details`, `warnings`, `reversible`, `items`), so `approve` answers `refused: changed`, with the new preview, when any of them
differs. Item and warning order do not matter; a listed item that has gone is still tolerated and a new one is still not applied,
as long as the other words are unchanged. What to check:

- A `preview` whose words change by themselves (a relative time, a clock, a random id) is now refused every time. Make it stable.
- A preview that words `summary` or `details` from its item list is asked again when an item goes.
- Fingerprints kept from 0.5.x no longer match (except `trusted_by_conversation` records, which are unchanged): read the record
  again with `get` or `list`, show it, and approve with that fingerprint.
- `SendCoordinator`'s fingerprint now also carries the warnings shown with the message.
  A warning that changed or went away needs a new approval.
- Fixed: a draft on the thread (one left by a send that failed) no longer counts its recipients as part of the thread, so the
  "was not on this thread" warning stays.

Also in this release, safety fixes; no export was removed. Under a spending cap, calls made side by side can now wait for each
other, and are refused (`SpendBusyError`) after ten minutes of waiting or (`SpendNotSavedError`) while the total cannot be
saved. A meter adds to the stored total instead of replacing it, and `SpendStore` takes an optional `withLock`. A listed
model id no longer prices a longer name (`gpt-4o-audio-preview` is counted at the highest price). Snapshots report many more
changes as not undoable, read excluded folders (up to a limit) and restore permissions where the backend has the optional
`chmod` and reports `mode`. `Subject.write` receives `from`. Change records carry `seq`, and another instance's unfinished
record is left alone for ten minutes. A workspace root of `.` now keeps paths inside it. `wrapUntrusted` neutralises
disguised closing tags. A call made from inside the loop reading a stream on the same capped client is
refused (`SpendBusyError`) if it would have to wait for that stream. A large excluded folder is listed as not undoable only
when a change in it is seen. An approval staged before 0.5.3 may be refused once as `changed`: approve the returned preview. Reminder text in the prompt is now one line each and marked as data (`reminderListBlock`); a claim judged to look like an instruction is held for confirmation even with the memory write gate off.
A model id that is not listed (such as a deployment name containing a listed one) has no price: it is counted at the highest
price, and a capped client that requires a price refuses it (`UnpricedModelError`) after the first such call.

**0.5.2** (same dependencies as 0.5.1). No export was removed. The default OpenAI model is now `gpt-6-luna`: `gpt-5-mini` was shut down on 2026-12-11, so every earlier version fails on that default. A spending cap now counts a client that reports no usage, from the size of the request and reply (marked as estimated), so it may stop where it did not before. Added: connecting an OpenRouter key by sign-in, long documents (the passages that matter for a question), telling tracking images from other images in mail, and the type files load under `nodenext`.

**0.5.1** (depends on `@buildaharness/flow-spec` ^1.3.0, `@buildaharness/harness` ^0.4.1). Additive: no export was removed. New parts for routines (a shared file lock, run and routine stores over files, IndexedDB and memory) and more of the mail, chat and text handling that Aielia's apps share. Routines marked "watch only" are not readable by earlier versions.

**0.5.0** (depends on `@buildaharness/flow-spec` ^1.3.0, `@buildaharness/harness` ^0.4.0). **Breaking** (a 0.x minor; `^0.4.0` ranges do not pick it up).
All the removals below are from the root entry point; the other entry points only gain names.

Removed, with no replacement (word-list checks: what a message means is judged by a model):

- Pattern tables (`parts.pattern_tables`): `compileField`, `compileSource`, `compileSourceLists`, `compileStringLists`, `compileJoinedSource`,
  `firstLanguageText`, `mergeWordSets`, `mergeKeywordTables`, `testAny`, `splitOnAny` and the types `PatternSource`, `CompiledPattern`, `LanguageTable`.
- The keyword risk judge (`parts.pattern_risk_judge`): `judgeRisk`, `judgeRiskByPatterns`, `splitSentences`, `RISK_NOT_JUDGED`, `PatternRiskLevel`,
  `PatternRiskJudgment`, `RiskPatternTables`, `RiskJudgePorts`.
- Family switches: `createFamilySwitches`, `FamilySwitches`, `FamilySwitchesOptions`.
- Turn interpreter support: `planCancelOutcome`, `reframeAllowedUnderPolicy`, `PlanCancelPlan`, `PlanCancelPorts`, `PlanCancelWording`; also
  `decompositionReframeEnabled`.
- Plan cancel by wording: `matchTaskCancel`, `CancelMatchTask`, `TaskCancelTables`, `TaskCancelMatch`.
- Keyword picking: `scoreByKeywords`, `bestScoring`, `pickByKeywords`, `pickIfConfident`, `KeywordTable` (`lookupOwn` stays).
- Fact text matching: `isNearDuplicateText`, `mergeTurnFacts`; the type `ReminderJudgements`.

Changed signatures and behaviour:

- `executeReminderToolWith(store, toolName, input)`: the `judgements` and `sourceUserMessage` arguments are gone, and a reminder is no longer
  refused for looking like a fact. The tool handlers' reminder port loses `textIsFact` and `messageIsFactOnly`.
- `buildTurnFactsWith(ports, sessionId, statedFacts, policyEnabled)`: no user message argument and no `lexical` port; only classifier-stated facts.
- `landingTier(fact)` takes no `byText` argument; a durable fact with no category is `semantic`.
- Turn interpretation and stages: no `bypass` result and no plan-cancel or reframe ports (`matchTaskCancel`, `cancelTask`, `cancelOutcome`,
  `looksLikeCodingFact`, `reframeAllowed`, `reframe`, `taskId`); `InterpretPorts` loses its `Match` type parameter.
- `isCancel` (plan drafting), `looksLikeDeadEnd` (tool yield) and `detectBatch` (draft stage) are optional ports.
- Mail: folders in `excludedFolders` are no longer offered, found by name, filed into or counted.

Added: `harnessNodes: 'execute'` on the execution context runs the harness canvas nodes (default: pass-through as before); the manifest
`minimumVersion` field in self-update (`updateAvailableNotice` takes it and says when an update is required); the Chat action parts (staged actions
and their apply, undo log, file/shell/email tools, shell output reply), `moduleOp` and `checkedChange`, the article judges, `settingRulesFromData`,
`emailSenderFor`, `adoptStagedCall`, `describeStagedResult`, `createThrottledSink`, `warnedText`, `workspaceRelative`, and
`expandMemoryConformance` in `/testkit`. Also new: `executeFileTool`, `executeShellTool`, `executeEmailTool`, `StagedActionHost` (the port that carries a staged action out), `undoWorkspaceDiff`, `explainShellOutput`, `recentTranscriptHistory`; `switchFromEnv` and `isLikelyEmailAddress` in `/tool-server`; `mailTodayLine` and `mailDatedMessage` (`/mail`: the model is told today's date in mail review), and the article judges' functions (`proposeSectionDependencies`, `proposeSourceClaimLinks`, `resolveSectionImpact`, `assessSourceImpact`, `suggestNewIdeas`).

**0.4.0** (depends on `@buildaharness/flow-spec` ^1.2.0, `@buildaharness/harness` ^0.3.3). New since 0.3.5, all additive: the entry points
`/app`, `/approval`, `/changes`, `/tool-server`, `/mail`, `/mail/testkit`, `/plan-viewer/testkit` and `/testkit`; the parts the generated
apps use (tool loop and control plane, memory with budgeted render and audit log, plans, goal tree, turn stages and commands, feature
switches, judges, mail workbench, change log, keyed record store, versioned formats). Generated apps and `@buildaharness/app-node` 0.2
need this version. A 0.x minor can change behaviour: `^0.3.x` ranges do not pick it up.

## Commands

```bash
npm run build --workspace=packages/runtime
npm test --workspace=packages/runtime
npm run typecheck --workspace=packages/runtime
```
