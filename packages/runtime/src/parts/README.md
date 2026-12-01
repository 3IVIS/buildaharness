# Shared parts

Plain functions exported by `@buildaharness/runtime`. No flow engine is needed. Browser-safe.

Framework exports (LangGraph, CrewAI, Mastra, Microsoft Agent Framework): not yet supported; no test runs these parts there.

## Structured model question

```ts
const verdict = await askModel({
  client,                          // any ILLMClient; or `ask: (system, user) => Promise<string>`
  system: PROMPT,
  input: { reply, constraints },   // a string is sent as is, anything else as JSON
  schema: SCHEMA,
  read: (parsed) => {              // undefined (or a throw) means "not usable"; null is a value
    const { done } = parsed as { done?: unknown }
    return typeof done === 'boolean' ? { done } : undefined
  },
  onUnusable: { failOpen: () => ({ done: true }) },  // or { failClosed: ... } or 'throw'
  model, onUsage, signal,
})
```

- **Inputs:** also `history` (messages between system and input) and `retryReminder` (ask once more after an unusable reply). With `ask`, there is no `schema`, `model`, `onUsage`, `history` or `retryReminder`.
- **Output:** what `read` returns, or what the `onUnusable` function returns.
- **Effects:** one model call, two with `retryReminder`.
- **Failure:** `onUnusable` is required. The function receives `{ kind: 'call_failed' | 'unparseable' | 'rejected', error?, content? }`. `'throw'` rethrows a failed call's own error, and raises `ModelAnswerError` for a bad reply. A spending-cap or budget error is a failed call: rethrow it from the function if it must not be swallowed.
- **Abort:** `signal` ends the wait and throws `TurnAbortedError`, never the fallback. A backend that ignores the signal still finishes its request.
- **Not covered:** retrying a failed or slow call (wrap the client with `withSideCallPolicy`), streaming, tool calls.

`parseModelJson(text)` is the reading step alone, for streamed or hand-built calls: everything `JSON.parse` accepts gives the same value; otherwise the outermost object or array inside fences or prose; otherwise the original `SyntaxError`.

## Untrusted content

```ts
const injection = await judgeInjection(page, client, { onUnusable: { failOpen: () => ({ flagged: false }) } })
const forModel = wrapUntrusted(withInjectionWarning(page, injection))
```

- `wrapUntrusted(text)` puts the text between `<untrusted_external_content>` tags and neutralises any such tag inside it. `defangUntrustedTags(text)` does only the second. Cannot fail.
- Tell the model what the tags mean: put `UNTRUSTED_CONTENT_PROMPT`, or your own wording, in its system prompt. The wrapper alone does nothing, and neither is a guarantee: an effect proposed after reading outside text still needs its own check.
- `judgeInjection(text, client, { onUnusable, model?, onUsage?, signal? })` is one model call. No word lists. An answer without a boolean `flagged` is unusable. It reports only.
- `withInjectionWarning(text, detection)` prefixes a warning to flagged text; the text is kept.

### May a model read this

```ts
const input = buildModelInput(
  message,
  (m) => (allowed(m) ? { ok: true } : { ok: false, reason: 'excluded' }),
  (m) => `Subject: ${m.subject}\n\n${m.body}`,
)
if (input.ok) prompt.push(input.text)   // already wrapped
```

A refused item is never rendered and yields no text. A gate or renderer that throws propagates. The gate is synchronous: load stored settings first. The part guards only what goes through it; an app that wants a single choke point enforces that itself (Aielia Email does, with a source-scan test).

## Model client with a spending cap

```ts
const meter = await createCapMeter(store, { backend, model }, { keys: { total: 'app:spent-usd', byType: 'app:spent-by-type' } })
const llm = createCappedClient(client, meter, { getCapUsd: () => settings.capUsd, classify: (m) => callTypeByOpening(m, TYPES)?.id ?? 'chat', cachedTypes: ['chat'] })
await askModel({ client: withCallType(llm, 'support'), ... })   // the caller names the call
const model = textModelOf(llm)                                  // (system, user) => text, for code that must not hold a client
meter.spentUsd(); meter.byType(); meter.unpricedModels()
```

- **Ports:** a `SettingsStore` (totals survive a restart), and the app's call types. The part knows none.
- **Call type:** the name from `withCallType` wins; else `classify`; else the call counts in the total only.
- **Failure:** once the total reaches the cap no call starts, with `SpendCapReachedError`. A call already running is not cut off, so the total can pass the cap by what is in flight.
- **Unknown price:** under `unpriced: 'refuse'` (default) a model with no known price is refused with `UnpricedModelError` (a `SpendCapReachedError`) while a cap is set. This is learnt from the first call, which goes through, and is not saved across restarts. `'allow'` lets it run at $0; show `unpricedModels()`. The claude CLI is exempt.
- **Not counted:** a client that reports no usage at all.
- **Not this:** a per-session limit checked before each turn is `checkSpendCap` / `addTurnToSpend`.

## Settings store

`SettingsStore` is `getSetting(key)` / `setSetting(key, value)`, async. A key never written reads as undefined; what was written is read back as the caller stored it, so validate on read. `createMemorySettingsStore()` is the in-memory one, for tests and values rebuilt on the next start. Removing a key is not part of it.

## Approval bound to what was shown

```ts
const approvals = createApprovals({
  store: fileStore(fs, `${root}/.pending-actions`),     // or memoryStore()
  kinds: { write: fileWriteKind(fs, root), shell: shellKind(fs, root, execute), send: mySendKind },
})
const p = await approvals.stage('write', { path: 'a.txt', content })   // show p.shown
const r = await approvals.approve(p.id, p.fingerprint)                  // what was shown, and nothing else
```

- **A kind:** `parse` (the stored record is untrusted), `preview` (no effects; returns `shown` and `basis`), `apply`, and optionally `lockKey` and `maybeAppliedWarning`.
- **Binding:** the fingerprint is SHA-256 of `{kind, payload, basis}`, so a kind must put into `basis` every state that must not move. Approval also asks again when a warning appears that was not shown, or the action stops being reversible. `get` and `list` compute the preview afresh; a stored preview is never shown for a record that can be approved.
- **Items:** only ids that were shown are applied, and of those only the ones the preview still lists. Newly listed ones are not applied.
- **Results:** `applied` (with `next` for a chain), `refused` (`unknown`, `in_progress`, `changed` with the new preview, `invalid`), `not_applied` (the kind threw `NotAppliedError`, or the signal had aborted; still pending), `outcome_unknown` (any other throw).
- **May have happened:** after `outcome_unknown` the record is pending again with a warning and a new fingerprint, so only a new approval carrying the warning runs it. A claim left by a process that ended is never run; `recover(id)` makes it approvable with the same warning, and must only be called when nothing else can still be running it.
- **Limits:** one winner per record across processes needs `FsBackend.rename`; `lockKey` orders actions within one `createApprovals` only. Never offer `approve` to a model as a tool. A kind's error text reaches the caller as is.
- **Ports:** `PendingStore`, `FsBackend`, shell executor, clock. `fileStore`'s `decode` reads records written in another shape.

## Change log and undo

```ts
const log = createChangeLog({
  kind: 'file', subject: fileSubject(fs, root), ceiling: 200,
  store: adapterLogStore(adapter, { prefix: 'changes:', retain: 20 }),
})
const preview = await log.preview([{ id: 'a.txt', next: () => 'new text' }])
const done = await log.apply(preview, { label: 'write a.txt', confirmed: true })   // confirmed: needed above one item
await log.undo((await log.latestUndoable())!.actionId)
```

- **Subject:** `read`, `write` (a result per change), `same`; optionally `halfway`, for a write of several steps whose own half-done state a later undo may continue from. `null` means "does not exist".
- **Apply:** rows that changed since the preview are left alone and reported. The record is stored as `applying` before the write; if it cannot be stored, nothing is written. A failed write logs whatever did change.
- **Undo:** an item that changed since is never overwritten; it is reported (`changed_since`, `not_found`, `failed`). Items already as they were count as restored, so a cut-off undo can be run again. A refusal is returned in `refused`.
- **Interrupted record:** settled from the current state when next listed or undone. One that cannot be read stays `applying`.
- **Effects done elsewhere** (a shell command): `workspaceSnapshot` before and after, `snapshotEntries`, then `log.record`. Entries marked `unchecked` are restored without the changed-since check, and the preview names them.
- **As an approved action:** `undoKind(log)`, payload `{actionId}`.
- **Data kept:** records hold prior content. Delete-all must call the store's `clear()` or clear the adapter. Retention counts every kind sharing a prefix.
- **Limits:** one process. Another writer between the last check and the write is not detected. `fileSubject` refuses a file that is not text: write it another way and `record` it as not undoable.

## Job with progress and stop

```ts
const runner = createJobRunner({ spend: meter, activity: createActivityLog(store, 'app:activity'), pending: { store, key: 'app:pending' } })
const job = runner.start('verify', async (ctx) => {
  for (const [i, claim] of claims.entries()) {
    ctx.checkpoint()
    ctx.progress({ kind: 'count', label: 'Checking', done: i, total: claims.length })
    await check(claim, ctx.signal)
  }
}, { label: 'Check claims' })
job.subscribe(render)
job.stop('soft')                   // or 'hard'
const outcome = await job.done     // 'done' | 'stopped' | 'failed', with ms, usd, calls; never rejects
```

- **Stop:** `soft` ends at the next `checkpoint`. `hard` also aborts `signal` and ends the wait at once; the work may still finish, its reports are dropped and its next `checkpoint` throws. With `onHardStop: 'wait'` a hard stop aborts the signal but waits for the work.
- **Done despite a stop:** `stopRequested` is true.
- **Records:** kind, end, time and cost only; never the label or an error. `job.recorded` resolves when written. A failed write never fails the job.
- **Interrupted:** `interrupted()` names a job that never ended; `clearInterrupted()` once told. Another open window's running job looks interrupted. The marker holds the label.
- **Cost:** the difference of two spend readings, so jobs running together count each other's calls.
- **Also:** `summarizeActivity`, `activityReport`, `typicalMs`, `usuallyText`, `checklistAt`, `stageSentence`, `elapsedText`, `recentResults`. Resuming work is not covered.

## Tool policy gate

```ts
const manifest: ToolManifest = { read_note: { effect: 'read' }, send_note: { effect: 'outward' } }
const { decision, rule, reason } = evaluateToolGate({ tool, manifest, risk, controlState, origin })
const policy = toolPolicyFrom(manifest, () => ({ controlState: current }), askThePerson)   // a flow's ToolPolicy
```

- **Effects:** `read`, `local` (the app's own small records), `review` (a draft), `reversible` (move, label), `outward` (leaves the machine, destroys, writes files, runs code). The app declares one per tool.
- **Inputs:** only `tool` and `manifest` are required. `risk: 'UNKNOWN'` means it could not be assessed. `controlState` is the harness's, structurally. `origin: 'untrusted'` means proposed after reading outside content.
- **Order:** `outward` asks. `review` or `reversible` with untrusted origin asks. A control state that denies: `deny`. Escalation, then unknown risk: ask. A tool not in the manifest asks. Otherwise `allow`.
- **So:** an `outward` tool asks even under a denying state. An unlisted tool is denied under one.
- **Output:** `decision` (`allow` / `require_approval` / `deny`), `rule` (which line decided, so an app can word its own reason), `reason`, and `origin` echoed.
- **Failure:** never throws; an entry that cannot be read counts as unlisted. A caller that cannot ask a person treats `require_approval` as refusal.
- **Not this:** it decides on the tool's name only, never its arguments, and runs nothing. Binding a yes to what was shown is the approval part.
- **In a flow:** the policy can only add to what a tool or node itself declares.

## Batch judgement

```ts
const r = await judgeBatch(threads, {
  id: (t) => t.id,
  render: async (t) => mayRead(t) ? { text: wrapped(t) } : { skip: 'excluded' },
  system: PROMPT, listKey: 'triage',
  entry: EntrySchema, entryId: (e) => e.threadId,
  toRecord: (e) => ({ ...e }),
}, { ask, store: adapterRecordStore(adapter, 'triage:'), batchSize: 20, concurrency: 3 })
```

- **Spec:** also `settle` (decided without a model), `basis` (judge again when it changes) and `userMessage` (default: texts joined by `=====`). `toRecord` returns `undefined` for "answered, nothing to keep" and `null` for "not usable".
- **Resume:** running again skips items that have a record on the same basis, so it needs a persistent store. `again: true` judges them anyway.
- **Pinned:** a record the store reports as `pinned` is not overwritten, whether pinned before or during the call.
- **Failure:** never throws for a model failure. `failed` (the call threw), `unanswered` (no usable entry) and `notAsked` are kept apart; `failedCalls` also counts unreadable answers. A `SpendCapReachedError` stops the run (`spend_cap`). A store failure throws.
- **Stop:** `shouldStop` sends no further batch; `signal` ends the wait and nothing more is written; `budget` counts one call per batch.
- **Also:** `estimateBatch`, `readBatchEntries`, `memoryRecordStore`.
- **Not covered:** retries, tool loops. Wrapping outside text is `render`'s job.


## App identity and settings table

```ts
const settings = defineSettings<Config>(
  { model: { type: 'string', env: 'APP_MODEL' }, limit: { type: 'positive', env: 'APP_LIMIT' }, token: { type: 'string', secret: true } },
  [(c) => (c.limit && !c.token ? 'limit needs a token' : undefined)],
)
const { values, warnings } = settings.fromEnv(process.env, 'cli')   // 'build' reads `buildEnv`
const { config, overridden } = settings.resolve(await store.load(), values)
```

- **Outputs:** `keys`, `fromEnv`, `resolve`, `parse`, `invalid`, `validate`, `format` (secrets masked). `store` is a `ConfigStore<C>`; the Node one is `jsonConfigStore` in `@buildaharness/app-node`.
- **Effects:** none. The caller prints the warnings and passes the environment in.
- **Failure:** `parse` and `validate` throw `SettingError`; an unclear environment boolean is off; `invalid` lists `positive` settings that are not positive numbers, which a caller should refuse to run with.
- **`AppIdentity`** is the app's name as data (id, name, version, environment prefix, earlier data folder and storage names).

## App interface

```ts
const session = createAppSession({
  name: 'app', approvals, jobs,
  actions: { list: { input: z.object({}), stop: 'none', takesMessages: false, run: async (input, ctx) => ... } },
})
const job = session.start('list', {})
job.subscribe(render)                       // progress, text, note, decision, question, done / stopped / failed
const outcome = await job.done              // never rejects
session.resolve(decision.id, { choice: 'approve', fingerprint: decision.fingerprint })
```

- **Import:** from the package root or `@buildaharness/runtime/app`.
- **Also:** `describe`, `tell`, `answer`, `pending`, `resultOf(job)` (the result, or a throw).
- **Effects:** an action calls `ctx.stage(kind, payload)` (a kind of the approval part) and returns. It is never given `approve`. Only `resolve` applies, as a new job. Never offer `resolve` to a model as a tool.
- **Data:** input and results are copied through JSON; a function, Map, Set or Date is refused. Events carry only what a person should see: no prompts or model answers.
- **Failure:** `failed` with `message`, `retryable`, `partial`. Bad input, an unknown or repeated decision, or a changed one runs nothing; a changed one comes with a new `decision` event. A decline calls `onDeclined`.
- **Stop:** as declared. `none` ignores it; `soft` turns a hard stop into a soft one.
- **Messages:** `tell` reaches only actions that take them; unread ones come back in the outcome's `unread`.
- **Kept:** approvals use their store; questions and decisions survive a restart only with persistent stores. Jobs do not.
- **Not covered:** state queries (make them actions), change subscriptions, a transport.

