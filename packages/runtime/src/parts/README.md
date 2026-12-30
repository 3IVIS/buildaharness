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

## Ask and apply

```ts
const result = await askAndApply({
  client, callType: 'ideas', system: PROMPT, input: { article, request }, schema: SCHEMA, model, onUsage, history,
  read: (parsed) => (Array.isArray((parsed as { ideas?: unknown })?.ideas) ? (parsed as { ideas: unknown[] }).ideas : undefined),
  apply: (ideas) => ({ status: 'suggested', added: addAll(ideas) }),   // the app's write step
  failed: (reason) => ({ status: 'failed', added: [] }),
})
```

- **Inputs:** one question as for `askModel` (system, input, schema, model, usage, history, signal) plus `callType`, which counts the call under the step's own name, and three functions: `read` (the parsed JSON as the answer type, or undefined when its shape is wrong), `apply` (uses a checked answer) and `failed` (the result when there is none).
- **Output:** what `apply` or `failed` returns. Generic over the answer type and the result type.
- **Failure:** a failed call, a reply with no JSON and an answer of the wrong shape all call `failed(reason)`: the error's message, or `ANSWER_UNREADABLE`. Nothing is thrown by the call. An error thrown inside `apply` is not caught.
- **`askChecked`:** the first two steps alone, `{ ok: true, answer } | { ok: false, reason }`, for a step that asks several times and applies once.
- **Not covered:** what is written; that stays the app's `apply`, since it is bound to the app's own types.

`askForChanges` is the form for a change made of typed operations. The answer's operations are checked by an operation batch
(below); if it refuses them, or the answer has the wrong shape, the model is asked once more with the reasons. `mode: 'propose'`
stops at the preview (apply it later with `applyProposal`); `mode: 'apply'` makes all the changes or none and returns a line made
by `describe` from the applied operations, never from what the model said. When the answer holds questions, nothing is changed and
they come back for `createAskClarification(...).stageAndRespond`. The revision is taken before the call, so an edit made while the
model works gives `stale`. An aborted `signal` throws `TurnAbortedError`, as `askModel` does. A failed call is not repeated.

## Claim reconciliation

`reconcileModelClaims({ markdown, sections, claims, modelClaims }, { editText, create, makeId? })` matches the claims a model found in a text with the stored ones: a sure match keeps its id (changed wording goes through `editText`, which resets what depended on the old wording); an unsure match keeps the claim and sets `needsRecheck`; a confirmed claim the model no longer finds is kept with `needsRecheck`; an unconfirmed one that is gone is dropped and reported in `removed`; the model never changes a confirmed claim's kind; a quote that is not in the text goes to `unanchored`; a quote overlapping one already taken is ignored; the section is the deepest one that holds the position. Result `{ claims, added, matched, flagged, removed, unanchored }`, claims in text order. Generic over the claim and section types (`StoredClaim`). `readModelClaims(raw, kinds, fallback)` reads the model's `{ claims: [{ quote, kind, matchesId, sure }] }` (undefined when it is not a list). `batchSections(sections, markdown, maxChars)` groups sections so one call stays within a size. `dropLinksToMissing(meta, type, liveIds)` takes out links that end at a record of that type that no longer exists. Pure; the question to the model is `askChecked`.

## Record rules

`removeLinkRule(meta, linkId, byOwner, rule)` and `confirmLinkRule(meta, linkId, byOwner, { ...rule, confirmedOrigin })`: a link whose origin is protected (`rule.protectedOrigins`: confirmed, hand-drawn) goes only for the owner, and only the owner confirms; the result is `{ ok, meta }` or a refusal with the reason in `rule.messages`. `reviewTransition(current, next, by, rule)` says whether `by` may move a record's review state: a model (`rule.flaggers`) may flag it, never clear it; only the owner marks it cleared or leaves the flagged state. `findDanglingReferences(items, known)` lists every reference (`{ type, id, lead, noun? }`) whose id is not in the collection of its type, as `where` and `${lead} ${noun ?? type} ${id} that does not exist`, in the order given. Nothing is deleted. Pure; the wording is the caller's.

## Judge

```ts
const taskDone = defineJudge<{ task: string; output: string }, { done: boolean; reason?: string }>({
  marker: 'You judge whether an assistant actually accomplished a task',  // a phrase inside `system`
  system: PROMPT,
  schema: SCHEMA,
  input: (i) => ({ task: i.task, output: i.output }),
  read: (parsed) => { const { done } = parsed as { done?: unknown }; return typeof done === 'boolean' ? { done } : undefined },
  unusable: { failOpen: () => ({ done: true }) },   // or { failClosed: ... }
  skip: (i) => (i.output.trim() ? undefined : { done: true }),  // no call when there is nothing to judge
})
const verdict = await taskDone({ task, output }, { client, model, onUsage, signal })
```

- **Inputs:** the definition (prompt, schema, how to build the user message, how to read the answer, the fail-safe verdict, an optional skip) and, per call, `{ client, model?, onUsage?, signal?, retryReminder? }`.
- **Output:** the verdict `read` returns, or the fail-safe verdict. `read` and the fail-safe also receive the input.
- **Effects:** one model call (askModel), none when `skip` returns a verdict.
- **Failure:** as askModel with a stated choice; an abort throws `TurnAbortedError`. `defineJudge` throws when the marker is not in the prompt.
- **Marker:** `judge.marker` is the phrase a scripted client or a spending policy recognises the call by; `judgeMarkers(judges)` lists them.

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
const model = textModelOf(llm, { temperature: 0, maxTokens: 2048 }) // (system, user, options?) => text, for code that must not hold a client
meter.spentUsd(); meter.byType(); meter.unpricedModels()
```

- **Text model:** `TextModel` is `(system, user, options?) => text`; `options` is `{ maxTokens?, temperature?, signal? }`. `textModelOf(client, defaults?)` passes what is given (the call's options win over `defaults`) and nothing otherwise. A function of two parameters is still a `TextModel`; `askModel` and `judgeBatch` pass their `signal` as `options.signal`.
- **Ports:** a `SettingsStore` (totals survive a restart), and the app's call types. The part knows none.
- **Call type:** the name from `withCallType` wins; else `classify`; else the call counts in the total only.
- **Failure:** once the total reaches the cap no call starts, with `SpendCapReachedError`. A call already running is not cut off, so the total can pass the cap by what is in flight.
- **A client that reports no usage:** a call that answers without calling `onUsage` is counted by the size of its request and reply (about four characters to a token, shown as estimated), so the cap still stops it. It is an estimate: report usage for the real figure.
- **Unknown price:** under `unpriced: 'refuse'` (default) a model with no known price is refused with `UnpricedModelError` (a `SpendCapReachedError`) while a cap is set. This is learnt from the first call, which goes through, and is not saved across restarts. Until then, and under `'allow'`, its calls are counted at the highest price in the table (never $0), so the cap still trips, early at worst; show `unpricedModels()`. The claude CLI is exempt.
- **Not counted:** a client that reports no usage at all.
- **Not this:** a per-session limit checked before each turn is `checkSpendCap` / `addTurnToSpend`.
- **A typed cap:** `readSpendCap(text)` gives `{ ok: true, capUsd }` (empty: no limit) or `{ ok: false }` for anything that is not a positive amount.

## Settings store

`SettingsStore` is `getSetting(key)` / `setSetting(key, value)`, async. A key never written reads as undefined; what was written is read back as the caller stored it, so validate on read. `createMemorySettingsStore()` is the in-memory one, for tests and values rebuilt on the next start. Removing a key is not part of it. A file-backed one for Node is `fileSettingsStore(path)` in `@buildaharness/app-node`.

## Keyed record store

`createKeyedRecordStore({ backend, dir, suffix, validate?, upgrade?, versionField? })` keeps one JSON file per key, `<dir>/<safeFileStem(key)><suffix>`. `put` makes the folder and writes through a temporary file and a rename (`atomicWriteText`; a plain write when the backend cannot rename), indented two spaces with no trailing newline. `get` returns `ok`, `missing` or `corrupt` (`invalid`: parsed but `validate` said no; `unreadable`: could not be read, is not JSON, or `upgrade`/`validate` threw); a corrupt file is never rewritten or deleted, so a hand edit can be mended. `upgrade(value, version)` runs before `validate`, with the value of `versionField` when one is set; reading does not rewrite the file. `list()` reads every file with the suffix. `safeFileStem` keeps a safe id and gives one that needed rewriting a hash of the original, so two ids never share a file. One writer per key: there is no lock.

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
- **Binding:** the fingerprint is SHA-256 of `{kind, payload, basis, shown}` (`shown`: summary, details, warnings, reversible, items; plus origin and the number of unknown outcomes), so a kind must put into `basis` every state that must not move, and `preview` must word the same state the same way (no clock, relative time or random id, or it can never be approved; the order of warnings and items does not matter). A listed item that has gone does not void the approval as long as the other words are unchanged, and one listed since is never applied by it. The fixed preview of `trusted_by_conversation` is left out of the hash, so records stored for it keep their fingerprint. `get` and `list` compute the preview afresh; a stored preview is never shown for a record that can be approved.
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

`undoLatestWhole(log)` undoes the newest action only if every item of it can be restored. `redoRecorded(log, record)` makes an undone action again, as a new one with the same label, only if every item is still as that action found it. Both answer `done`, `nothing`, `changed` or `failed`. The order of redos, and dropping them after a new change, are the caller's.

## Operation batch

`createOperationBatch({ log, read, rules })` applies several typed operations to a collection **all or none**. `log` is a change log
(above) over the same items, `read` returns all of them (with a revision, or one is hashed from them), and `rules.apply(draft, op)`
returns the reason an operation cannot be applied; `rules.validate(draft)` checks the result.

```ts
const preview = await batch.preview(ops, { baseRevision })   // ready | stale | rejected (all reasons at once)
const result = await batch.apply(preview, { label: 'Move two jars', confirmed: true })
await batch.undo(result.record.actionId)                     // the whole batch, or nothing if an item changed since
```

A change made to any item between preview and apply makes the batch `stale`. If a write fails, what was written is undone. This is
not a storage transaction: a process that ends mid write leaves a log record to undo by hand.

`applyOperations(items, ops, rules)` runs the same rules on items in memory, all or none, for code that stores the result itself.

## Chat modes

`routeChatMode({ mode, read, outcomeOf })` says where one message goes under the modes Auto, Just answer, Suggest and Change: `apply`,
`propose`, `draft`, `review` or `answer`. `read` (the app's model call, with its own prompt and intent values) runs in Auto only.

```ts
const route = await routeChatMode({ mode, read: () => readWish(message), outcomeOf: (r) => OUTCOME[r.wish] })   // null = stopped
const box = chatModeBox({ auto: 'Decide for me', answer: 'Only talk', change: 'Change the bed' }, hints)
```

A forced mode makes no reading call, Just answer changes nothing, and a failed or unclear reading is `answer`. A `read` that returns
`null` (the person stopped) routes nowhere, and a thrown stop passes through. `chatModeBox` gives a mode box its options from the
app's wording; an app with its own stored value for a mode passes it (`{ change: 'edit' }`) and reads it back with `chatModeOf`.

## Documents of a folder

```ts
const folder: DocumentFolder = { fs, root, mayRead: excludingGate(['private', 'taxes.txt']), extractors: { '.docx': async (path) => wordText(path) } }
const { documents, skipped, truncated } = await listDocuments(folder)
const r = await judgeBatch(documents, { ...documentJudgeParts(folder), system, listKey, entry, entryId, toRecord }, { ask, store })
const input = await documentModelInput(folder, documents[0]!)   // { ok: true, text } already wrapped, or { ok: false, reason }
```

- **List:** by name, so the same folder gives the same list. Skips, and reports, hidden names, `.git` and `node_modules` and the app's own folders, other extensions (default `.txt .md .markdown .html .htm`; an extractor adds its own), files over `maxFileBytes`, folders deeper than `maxDepth`, and names with `/`, `\` or NUL. Over `maxFiles` or `maxEntriesPerFolder` the listing is `truncated` and says why.
- **Links:** never followed, inside the folder or not, dangling or looping: an entry whose real path is not its own place is skipped. Without `realpath` on the backend this check does nothing. Read checks the path again, so a file swapped for a link after listing is refused.
- **Text:** plain text and markdown as written (byte-order mark, CR and control characters removed); HTML through `htmlToMarkdown` (scripts and styles dropped), read up to `maxHtmlChars` because that reader slows down quadratically on hostile markup. Cut at `maxChars` (`truncated: true`), never in a surrogate pair. A file with U+FFFD or a NUL byte is `not text` (`looksBinary`).
- **Word, PDF:** not read here. Give `extractors[ext] = (path, ref) => text`. chat-ui's `readFileText` (mammoth, pdf.js) works on a browser `File`, so it cannot be passed as is; an extractor reads the bytes itself.
- **Outside content:** every name and text is outside content. `documentModelInput` is the one way to a model: it asks the gate, then reads, then wraps name and text together, with the name escaped by `escapeFileName` (hidden and reordering characters as `\u{..}`). A refused or unreadable document gives a reason and no text.
- **Gate:** `mayRead` is the "may a model read this" rule (`ReadGate<DocumentRef>`), asked before listing and before every read. `excludingGate` refuses by folder name (any level), file name or path prefix, case-folded. Excluded paths still appear in `skipped` for the person; do not send `skipped` to a model.
- **Any source of items:** `judgeBatchFrom(source, spec, options)` lists an `ItemSource` (all pages) and judges what it lists; `documentItemSource(folder)` is the folder as one, and `mailThreadSource` (`@buildaharness/runtime/mail`) is the threads of a mailbox, with `mailJudgeParts` for what a model is shown of one (privacy gate checked again, text wrapped as outside text). For documents the result is the same as `judgeBatch` over the listing.
- **With `judgeBatch`:** `documentJudgeParts(folder)` gives `id` (the relative path), `basis` (the size: an edit that keeps the size is not noticed), `render`, and `readId`. A refused document is a skip with the gate's reason. The model is shown the id escaped, so `entryId` can return the answer's id as it is: `readId` (`unescapeFileName`, the inverse of `escapeFileName`) reads it back before matching, and an id that is not found that way is tried as written. Spread the parts and the answer is matched with no un-escaping in the app. An ordinary name is shown unchanged.
- **Not covered:** reading a binary file's bytes, watching a folder, following links on purpose.

## Moving files

```ts
const mover = createFileMover({ fs, root, store: adapterLogStore(adapter, { prefix: 'moves:', retain: 20 }), fingerprint: nodeFileFingerprint })
const approvals = createApprovals({ store: fileStore(fs, `${root}/.pending-actions`), kinds: { move: mover.moveKind, undo: mover.undoKind } })
const p = await approvals.stage('move', { moves: [{ from: 'a.txt', to: 'done/a.txt' }] })   // show p.shown; nothing moved yet
const r = await approvals.approve(p.id, p.fingerprint)                                       // applied: { actionId, moved, failed }
const last = await mover.log.latestUndoable()
const u = await approvals.stage('undo', { actionId: last!.actionId })                        // shown as "done/a.txt -> a.txt"
```

- **Staging refuses (throws):** a path outside the folder as text or after links, a link (as source, or in the way of the destination, dangling ones included), a folder, a missing source, a destination that exists (a move never replaces), the same source or destination twice, a destination that is another move's source, a path inside `.git`, `node_modules` or the app's own folders (`protectedFolders`), more than `maxMoves` (default 200), and a destination name with control, hidden or reordering characters, a backslash, a trailing dot or space, or over 255 characters per name.
- **Shown:** `from -> to` for each file, with names escaped (`escapeFileName`), and each file as an item the person may untick. The fingerprint covers every source's content fingerprint, so a file edited, removed or replaced after staging makes `approve` answer `refused: changed`.
- **Applied:** the plan is checked again, the intent is logged before the first rename, then each file is renamed (never copy-and-delete: a backend without `rename` is refused at `createFileMover`). A move that fails is reported in `failed` and the file stays where it was; the rest are kept and logged (`partial`). Nothing moved is `not_applied`.
- **Undo:** `mover.undoKind`, or `mover.log.undo`. A file edited since (by content fingerprint), removed, or moved again is left alone and reported (`changed_since`, `not_found`); so is a move whose original place is now taken (`failed`). A log record is not trusted: both paths are checked again on each read and write.
- **Planning:** staging is all or nothing and throws on the first bad move. `mover.planMoves(requests)` checks each wanted move alone with the same rules, and returns `{ moves, refused, later }`: `moves` is a payload that stages (at most `maxMoves`), `refused` is `{ from, to, reason }` (a bad destination name, a missing source, a link, a destination that exists, a duplicate source or destination, a destination that is another planned file), `later` is what is over the limit. Reasons name files escaped. It moves and stages nothing, and staging checks again. So an app does not copy the mover's name rules.
- **Fingerprint:** default is size and SHA-256 of the text reading, which is exact for text only. For Word, PDF and images pass `nodeFileFingerprint` from app-node (bytes).
- **Limits:** one process. Another writer between the last check and the rename is not detected; where `rename` replaces an existing file, a destination created in that instant can be replaced. Folders made for a destination stay after an undo. Files only. Never offer `approve` to a model.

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

## Tool control plane

```ts
const state = createTurnControlPlaneState(['read_file', 'fetch_url'])        // once per turn
const cs = recordToolOutcome(state, { toolName, ok, negative, callKey, summary })   // after each call
evaluateToolGate({ tool, manifest, controlState: moreRestrictiveControlState(state.controlState, harnessState) })
```

- **What it does:** turns one turn's tool outcomes into a live harness `ControlState`, so the gate can refuse a retry loop. Pure and in memory; the state is the caller's value and is lost at the end of the turn.
- **Outcome:** `ok` false is a failure. `negative` (a call that worked and found nothing) is free twice for the same `callKey`, then counts. Eight counted failures deny; the ninth call is refused.
- **`pinNormal`:** records everything but never restricts (for comparing with the gate off). The app decides from its own settings; this part reads no environment.
- **`moreRestrictiveControlState(a, b)`:** whichever of two states restricts more; ties keep `a`.
- **Not this:** it does not decide (that is the gate) and does not persist a state across a resume.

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
- **Failure:** never throws for a model failure. `failed` (the call threw), `unanswered` (no usable entry) and `notAsked` are kept apart; `failedCalls` also counts unreadable answers. `firstError` is the first error of the run, `{ kind: 'call_failed' | 'spend_cap' | 'unreadable', message }` (a missing key is a `call_failed` with its text; the message is outside text, show it as such); `onBatch` gets the same as `batch.error`. A caller that must stop on one kind of error (a missing key) checks before the run. A `SpendCapReachedError` stops the run (`spend_cap`). A store failure throws.
- **Stop:** `shouldStop` sends no further batch; `signal` ends the wait and nothing more is written; `budget` counts one call per batch.
- **Spec:** `readId(shown)` turns the id the model was shown back into the item's id (see Documents of a folder).
- **Also:** `estimateBatch`, `readBatchEntries`, `memoryRecordStore`, and `judgedRecords(items, spec, store)`, the items whose record is on their current basis, with the record: what a later step (a move plan, a report) may act on, never an answer about an item as it was. What to do with them (a predicate, a destination) is the app's own two lines.
- **`ask`** is a `TextModel`: the run's `signal` arrives as `options.signal`.
- **Not covered:** retries, tool loops. Wrapping outside text is `render`'s job.


## Report file

```ts
const r = await writeReport(documents, documentJudgeParts(folder), store, {
  fs, folder: '/notes', fileName: 'digest.md',
  title: 'Action items', groupBy: 'owner', itemsField: 'items',
})
```

- **What it does:** takes the items that have a record on their current basis (`judgedRecords`), builds one markdown report from the records, and writes it. `buildReport(rows, unanswered, options)` is the text alone.
- **Options:** `title`; `groupBy`, a field of each record, or, with `itemsField`, of each element of that list of objects (a record or element without it goes under "(none)"); `itemsField`, the record field that holds the list. Each line is the element's other scalar fields and the item's path. Groups and lines are sorted, so the same records give the same text.
- **Counts:** the report says how many items have an answer, how many lines are listed, and how many items have no current record yet (never judged, or changed since): those are counted, never listed.
- **Never model-written:** the text, the folder and the file name come from the app; a model's words are data in it, cleaned of line breaks, hidden characters and markup. The file name must be a plain name ending in `.md` or `.txt`; a name with a path, a leading dot or `..` is refused. The folder must exist; a link that leads out of it is refused. The first line of the file is a marker comment; a file that exists without it is not a report of the app and is never replaced.
- **Write:** to `.<name>.tmp` in the folder, then renamed over the old report, so a failure leaves the old report whole. A backend without `rename` writes in place (`atomic: false` in the result). The report is cut at 1,000,000 characters and says so (`truncated`).
- **Failure:** throws for a bad file name or folder, a target that is a folder, or a write that fails (the temp file is removed).
- **Not covered:** other formats, several files, reports of anything but kept judgement records.

## Feature switches

```ts
const features = createFeatures({ defs: FEATURES, store: settingsStore, env: process.env })
if (await features.on('semantic-compaction')) { /* ... */ }
const change = await features.set('plan-mode', 'gated')   // { ok: false, reason } when refused
const rows = await features.settings()                     // for a settings screen
```

- **Value:** the operator's environment variable (`pinned`) > the user's saved choice (`user`) > the default. A switch is off unless its default is true. States are `{ id, value, source, locked, reason? }`.
- **Kinds:** `switch` (on/off), `mode` (one of `choices`), `budget` (a number between `min` and `max`, optionally whole).
- **Who:** a `who: 'operator'` feature is read only from its variable; a stored value for it is ignored. A `locked` feature always has its default.
- **Requires:** a feature that differs from its default while a switch it `requires` is off reads as its default, with the reason; `set` refuses it. Turning a required switch off is allowed, and the result names the features that now read as off.
- **Never on by accident:** a pin that is not clearly on or off holds a switch off, with the reason; a stored value of the wrong type, a word that is not a choice or a number out of range is ignored, never coerced.
- **Persists** the user's choices as one object under the key `features` of the app's `SettingsStore`. `reset(id?)` removes them.
- **Failure:** `set` and `reset` return `{ ok: false, reason }` for an unknown id, a locked or pinned feature, an operator feature, a missing requirement or a bad value. A failing store throws its own error. `createFeatures` throws for definitions that repeat an id, require what does not exist or require each other in a circle.
- `resolveFeatures(defs, persisted, env)` is the same rule without a store; `featureOn`, `featureMode` and `featureBudget` read a value from resolved states.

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


## Versioned formats

```ts
const articleFormat = defineFormat({ name: 'metadata file', current: 2, schema: MetaSchema, steps: { 1: (raw) => ({ ...raw, tags: [] }) }, settle: [repairIds] })
const read = articleFormat.read(JSON.parse(text))   // { ok: true, value, from, migrated } or { ok: false, code, reason }
const json = articleFormat.write(value)             // plain JSON stamped with the current version
```

- **Order:** steps run on the raw value, version by version (`steps[n]` turns n into n+1), then the schema checks it, then the `settle` repairs run. Repairs belong to the current version, must be safe to run again, and never change the version.
- **Refuses, never partial:** not an object, no version, a version newer than `current` ("Update the app to open it"), a failed check (names the field), a throwing or missing step. Nothing throws on bad data.
- **Unknown fields** are kept unless `keepUnknown: false` (an app whose stored form has always dropped them keeps that).
- `olderWithoutStep: 'accept'` reads an older version that has no step as it is, keeping its stored version; the default refuses it.
- `messages` replaces the wording of any refusal, so an app keeps the sentences its tests pin.

## Mail contract

```ts
import { mailSourceOf, mailThreadSource, mailWriterOf, createMemoryMailbox } from '@buildaharness/runtime/mail'
const source = mailThreadSource(mailSourceOf(provider))          // ItemSource<Thread>: lists only what the privacy gate lets a model read
const writer = mailWriterOf(provider, () => ({ move: true, send: false, delete: false }))   // refuses a switched-off action before the server
```

- **One interface:** `EmailProvider` is what every backend implements. `MailSource` is its read side, `MailWriter` its write side, so a part that only reads is given nothing that changes mail.
- **Privacy gate:** off until the owner switches the account on; folders, senders and `@domain`s can be excluded. A thread with one refused message is not listed and not returned by id.
- **Switches:** move, label, star, mark read and draft are on; send and permanent delete are off. Read on every call, so a change takes effect at once.
- **`ItemSource<I>`:** `id`, `list`, `get`, optional `changes`; `documentItemSource(folder)` is the folder's. `createMemoryMailbox` is an in-memory provider for tests.
- A design's `mailbox` port names the route and exclusions; the host writes the provider. Exports refuse such a design.

`LocalMailProvider({ account, source, localAccountId, actions? })` reads mail a desktop program already downloaded through the read-only `LocalMailSource` port (changes only through `LocalMailActions`; never sends or deletes); `AppleMailActions` is the scripted adapter over a `ScriptRunner`; `classifyLocalFolder`, `resolveFolderKinds`, `inferOwnAddress`, `recentInboxCounts` and `mapLocalSourceError` are the helpers. Support in the four frameworks: missing.

**Rule gate.** `createRuleGate(cache, { triage, correspondents, ownAddresses })` is the `RuleGate` the filing rules ask after every match; `threadEligibility(messages, triage, rec)` is its pure decision (first reason that applies: `no_triage`, `needs_reply`, `deadline`, `waiting_on`, `category` (only newsletter, receipt, notification, promotion are no-action), `you_wrote_in_thread`, `correspondent`), `correspondentsOf(cache, account)` finds the addresses the owner has written to and `eligibleMessageIds(messages, gate)` the examples that may back a rule. It fails closed: no triage record, not eligible.

**IMAP sign-in.** `signInImap({ platform, store, newId?, now? }, input)` resolves the typed server (`resolveImapServer`: a preset, or plain host names), registers the hosts and hands the password to `platform.transportFor(id, server)`, tests the login by listing folders, then saves the record; a failure after the password was stored calls `platform.clearPassword(id)` and throws an `ImapSignInError` (`describeImapFailure` words it per provider). `buildImapProvider`, `reopenImapAccount`, `removeImapAccount` and `suggestImapSettings` (form values from an Apple Mail account) go with it. The `ImapPlatform` is the host's: the desktop app's transport talks to Rust, which keeps the password.

## Text anchor

`findNearest(text, quote, hint)` is the occurrence of a quote nearest where it was (the first on a tie; -1 when absent or empty). `findTolerant` allows any run of white space in the text to stand for any run in the quote. `findWithContext(text, anchor)` chooses between equal passages by the words remembered before and after (`contextAround` takes them). `locateAnchor(text, anchor, rules?)` tries exact, then context, then tolerant, and reports `found` with `how`, or not found; `rules` limits it, so an app whose stored anchors were made by the exact rule alone passes `['exact']`. `refreshAnchors(items, text, { anchorOf, settle })` returns a list of the same length: `settle` is given each item and where its anchor is now, and keeps it (Write marks a comment `outdated` and a suggestion `stale`; nothing is dropped). `sentenceAround` and `textUnitAt` find the sentence or selection under a cursor. All pure.

## Anchored proposals

A proposal is `{ id, span: { start, end, quote }, replacement, state }` plus whatever the app adds. `proposeReplacement` records a pending one for a quote found in the text (the text is not changed). `acceptProposal` replaces the quote nearest where it was, refuses when it is gone (`stale`), shifts later pending proposals with the text and stales overlapping ones; the app does its own follow-up from the returned `accepted` and `at`. `rejectProposal`, `editProposal` (the first step of an edited accept: change the replacement, show it again, accept as it stands; `acceptProposal(..., edited)` does both at once and records `edited_accepted`), `refreshProposals` (stale or moved), `expireProposals` (older than a time becomes stale, never dropped) and `proposalFingerprint` (a hash of quote, replacement and the text at the span, for a decision). `messages` replaces the wording of any refusal.

## Fact memory core

The pure rules of a user-facts memory (layer 1 of `parts.fact_memory`), with no clock, ids or storage of their own. `admitCandidate(candidate, gateOn)` is the write gate: with it off the candidate passes unchanged; on, a model-inferred (or non-user-origin) candidate with no complete judgement fails closed to `session`, a secret is replaced by the model's secret-free text or dropped when nothing is left, an instruction-shaped claim is `flag`ged for the pending queue, and a non-user origin never promotes. `resolveWriteRoute(mode, writer, fact)` says `durable`, `pending` or `session` from the fact's source, durable bit and confidence (modes `auto`, `staged`, `user_only`; an unknown mode is the default). `renderFactsBlock(facts, budget, { tierOf, tierPriority })` renders under a character budget by tier, then newest, and counts what did not fit. `planSupersession` says what a keyed durable write retires (same key and project) and returns the audit drafts with pre-images and the replacement. `appendAuditEntries` numbers drafts after the log and rotates it, keeping any entry newer than the consolidation watermark; `checkUndoable`, `undoGroupMembers` and `withholdForgotten` read the log. `commitDurable(port, key, next, drafts, appendAudit)` is the one way the durable list changes. Storage is the app's `FactStorePort` (`list` and `put` by key). Extraction, tiers and the classifier stay in the app. The shared contract is `spec/memory-core.json`.

## Fact memory wiring

```ts
const wiring = new FactMemoryWiring({ repo, raw, lock, makeTransaction: (r) => new MemoryTransaction(r), clock, keys, auditKeep, eventsKeep, eventsStored: () => eventsOn() })
const digests = new FactSessionDigests({ isMemoryOff, makeStore, write, end, queueCandidates, summaryHeader })
```

- `FactMemoryWiring.transaction(task)`: one writer at a time (the app's lock), all writes of the task land together with the audit log first (it holds the pre-images), and the events the task collected go to the extra sinks only after the commit.
- `emitEvents` numbers events (continuing the stored log or the last number given, so sinks keep counting while the stored log is off) and keeps them in a bounded stored log when on. `appendAuditEntries` rotates the audit log but keeps every entry newer than the consolidation watermark. `getEvents` and `getAuditLog` read them.
- `FactSessionDigests`: `writeSessionDigest` (session edge) and `flushBeforeCompaction` are fail-open (null / 0), skipped without a user message and while memory is off; the cost of their calls is in `usage`.
- **Not here:** the fact type, the single durable commit point (the app keeps one place that writes the durable list), the flags, the model call that writes a digest.

## Fact memory digests and reviewer

Layers 2 and 3 of `parts.fact_memory`. No environment variable is read; the app passes clocks, flags and its own types.

`fact-memory-forgotten.ts`: keeps what the user forgot from coming back. `ForgottenFacts.forget(fact, erase)` scrubs stored digests and pending guesses; later digest, flush and reviewer writes go through `screen`/`keep`. Whether a text gives a forgotten fact away is the model's judgement; no judgement drops the text. A plain forget keeps the fact's text in `memory-forgotten` (never shown or exported); an erase keeps none and instead hides the messages that state it from the writers, by fingerprint (a later reply that repeats it is not caught).

Layer 2, `fact-memory-digest.ts`: one rolling handoff digest per conversation, kept apart from the durable facts. `DigestStore(memory, { retentionDays, now })` keeps `episodic:<sessionId>:<conversationId>` plus an `episodic-index` list (a memory adapter cannot list keys), lists newest first, drops what is past retention, and `forget`s or `exportAll`s. `conversationDigestId` mints a conversation id once per session and `endConversation` clears it after the final digest. `callDigest(llm, input, model, onUsage, deps)` is one bounded model call: it fails closed (returns null) on an error, an empty digest or a missing secret or instruction judgement; a secret is replaced by the model's `redactedDigest` through `admitCandidate` with the gate forced on; an instruction-shaped digest is kept and `flagged`. With `extractFacts` it also returns the durable statements the user made, each with its own judgement, for the app's write gate. `deps` carries the app's `shorten`, `categories` and clock. `writeDigest` folds the existing digest in and stores the result. `executeRecallTool(reader, input)` is the read-only `recall_memory` tool: no id gives an index of the newest digests, an id gives that digest, all wrapped as untrusted; a bad id or reader failure returns an `Error:` text. `recallPointerBlock(reader, enabled)` is the one-line pointer for the prompt, empty unless the tool is on and a digest exists.

Layer 3, `fact-memory-reviewer.ts`: `proposeMemoryOps` reads only the user's own messages (memory block stripped, recent ones whole, older ones clipped) and proposes `upsert` or `retire` entries, each with the user's words as evidence; at most five, and a failed call proposes nothing. `verifyMemoryOps` checks each against the user's messages (supported, scope no broader than stated, not a one-off made into a rule) and fails open to `not_checked`. `ReviewTrigger(every)` fires on the Nth turn without a memory write. `MemoryReviewer(port, llm, model, getTranscript, { every, verifyEnabled })` runs one review off the turn: it stops when memory is off, checks an abort between every step and before the write, and hands the verified entries to `port.stageReviewerOps` (the app's pending queue). It never throws. The app's fact type, categories and staging stay in the app.

Layer 4, `fact-memory-consolidation.ts`: `proposeConsolidationOps(input, llm, model, onUsage)` is one bounded call over the stored facts (each with a ref, its text, its source and its usage counters), the changes since the last pass and the budget; it proposes `merge`, `supersede` and `tighten` entries. Anything that names an unknown ref, repeats a ref, or has the wrong shape for its kind is dropped on its own; at most 50 come back; a failed or unusable call returns `undefined` so the caller changes nothing, not even its watermark. `findArchiveCandidates(facts, nowMs, windowDays)` is the one deterministic rule, over timestamps and never text: a live fact whose last injection (else its stated time) is older than the window; the default is `DEFAULT_MEMORY_RETENTION_DAYS` (90). The proposal and state types (`ConsolidationProposal`, `ConsolidationState`) are here too. Nothing here writes: staging, accept or dismiss, and the write through the app's one durable writer and its audit log (`appendAuditEntries`, `commitDurable` in layer 1) stay with the app, as does the flag that turns consolidation on (it ships off).

Layer 5, `fact-memory-service.ts`: `new FactMemoryService(ports)` is the orchestration of layers 1 to 4 over the app's ports, generic over the app's fact, stated-fact, contradiction and corroboration types and its transaction class. It does `recordFacts` (gate, then one batched entry-time contradiction check against Knowledge, the uncertain model-inferred guesses and the rejected pool; a contradiction with a guess retracts it, a corroboration lifts its confidence or re-queues a rejected match as `previouslyRejected`; a keyed fact replaces the live one and keeps the old in the retired list; the route comes from the write mode), `stageReviewerOps`, `submitCandidate`, `runConsolidation` (cost gate before any model call, nothing applied, the watermark does not move on a failed call), `acceptProposal`, `dismissProposal`, `confirmPendingFact` and `...Category`, `rejectPendingFact` and `...Category`, `undoAudit`, `forgetFact`, `forgetArchived`, `eraseFromAuditLog`, `restoreArchivedFact`, `loadFacts` (budgeted or legacy render, usage counts kept for a later flush), `queueFlushCandidates`. The ports are the repository, a transaction runner (one writer, all writes land together), the app's single `commitDurable` (the only way the durable list changes; the service never writes it itself), the audit and event writers, the contradiction check and consolidation proposals (already bound to the client and model), the clock, project, write mode, budget and the switches (read fresh on every call). A model call never runs inside a transaction. The state it keeps in process is the usage counts waiting to be flushed, the block last injected and a write counter.

## Tool loop

```ts
const out = await runToolIterations({ messages, maxIterations: 8, sources, llm, summaryOptions, summarizeWhenOutOfSteps: true, onToken,
  step: (dispatched) => stepToolLoop(messages, dispatched, ports) })   // ports: llm, tools, callOptions, gate, execute, stage, hooks
const saved = await persistPausedLoop(out.result, { store, key: (id) => `loop-pending:${id}`, state: (resume) => ({ ...resume }) })
```

- **What it does:** the generic half of a tool-using turn. One iteration asks the model, nudges once on an empty reply, never shows leaked tool-call syntax, runs each proposed call through the gate, records the outcome, folds the result back, and streams the final answer with markup held back. The loop ends with `final`, `needs_approval` (from the app's `stage` port) or `escalated`; when the steps run out one tool-less summary call is made.
- **Ports:** `llm`, `tools`, `gate(call)` (allow, deny, require_approval; usually the tool gate over the control plane), `execute(call)`, `stage` (calls that pause for approval, and calls a backend already staged), `hooks` (reporting, trace, outcome recording), `callOptions` (model and backend gate hooks, passed straight to the client). Pause storage is `persistPausedLoop` over any `{ set }` store.
- **Batch research and investigation (`tool-batch.ts`):** one request naming N similar lookups is resolved item by item, each in its own bounded sub-loop. `batchProbeCount` and `projectBatch` probe first and project the rest (a large projection needs confirmation, `batchConfirmationReason`); `trimmedAverage`/`nextItemBudget` calibrate each allowance (`BATCH_*` constants); `deadEndStopRule` and `resolutionFromSubLoop` end and map a sub-loop; `resolveRemainingBatchItems` runs the rest under the turn ceiling; `synthesizeBatchReply` writes one reply and appends the items never attempted; `buildBatchBudgetTrace` measures the turn. `runInvestigation` is a bounded read-only investigation (web search, reminders, a breadth-first workspace read; `INVESTIGATION_WALK_*`).
- **Wrappers of the flat and batch loops (`tool-loop.ts`, `tool-batch.ts`):** `runFlatToolLoop`/`resumeFlatToolLoop` build (or rebuild after an approval, `resumeLoopMessages`) the conversation, run the iterations under the step ceiling (`remainingIterations`; `recoveryIterationBudget` for the harness-driven loop) and hand the outcome to the app's `persist`. `toolsFromGroups` lists the configured tools in order; `toolOutcomeRecord` shapes one finished call for the control plane. `resolveBatchItemLoop` runs one item in its own sub-loop (item prompt, fresh dead-end window, result as resolution) and `runBatchLoop` is the gated entry: probe, calibrate, confirm or resolve and synthesize.
- **Not this:** what a tool is (names, running, staging kinds, source quoting) and the pending-state format stay the app's. Held by the differential snapshots in `packages/aielia/src/agent-loop.differential.test.ts`; support is `missing` in all four frameworks.

## Source weighing

`createSourceExcerpts({ rules, excerptChars, make })` says which tool results are sources: the first rule naming the tool gives the key (a path, a query), `from(tool, input, text)` builds the source from the first `excerptChars` of the result and `push(sources, ...)` adds it (nothing for another tool). `createSourceWeigher({ assess, record, turnStore, harnessStore?, render })` is one turn's weigher: the first judged weighing is recorded in the turn's evidence store and in the harness's when it has one, and an answer that did not weigh the sources comes back as the note to answer again with; a weighing that could not be made, or a second one, does nothing. What a source is, which model judges it and the wording stay the app's.

## Batch confirmation

`createBatchConfirmation({ store, prefix?, newId?, format? })` keeps what a batch turn needs while the person decides on a large projection: `save(turn, gate)` stores the request and the probed results under `batch-pending:<id>` and gives the id, `load(id)`, `discard(id)`. Without `format` the state is stored as it is, unversioned (the shape Aielia has always stored); with a `defineFormat` format it is written with its version and read through the upgrade steps (a value that cannot be read completely loads as nothing).

## Loop notes

`createLoopNoteMessages({ review, recovery, steering, investigation })` turns a table of headers (`{ header, layout?: 'bullets' | 'paragraphs' }`) into the four message builders the harness proposer wants; `renderLoopNote(wording, items)` is the one layout rule (header, newline, `- item` lines or items separated by a blank line). The words are the app's.

## Harness run assembly

`assembleHarnessRunOptions({ initialTasks, maxSteps, factExtractor, complexitySignal, layerPolicy, reevaluateLayerPolicy?, hooks, emit?, switches, runInvestigation?, supervisor, changeReviewFacts, onReviewConflict?, onFailureModeSwitch?, onLearnedStrategySwitch?, isCheckableCriterion?, onTaskNotAccomplished?, shouldPause?, askMode, updateChannel?, onUpdateChannelError, checks, gates, extras? })` returns the `HarnessRunOptions` of one run, keys in the order the harness has always been given them. It is `harness_options` and `harness_checks` put together: a switch (`switches` table) or a check whose gate is off leaves its key present with undefined; `hooks` answers the layer hook from the failure plan for `failure_match` and the live plan for every other layer; the supervisor's decider and question channel are wired together while `supervisor.on` holds, and each decision or question is one `layerLine('supervisor', ...)` on `emit`; `askMode` becomes `'enabled'`/`'disabled'`; a failed mid-turn update check is reported through `onUpdateChannelError` as `mid-turn update check failed: <message>`. What each check asks the model, the flags and plans behind the gates, and the event shape are the app's. Held by `packages/aielia/src/harness-bridge.differential.test.ts` and `harness-bridge-options.differential.test.ts`.

## Tool step wiring

`createToolStepWiring({ sessionId, onToolStep?, summarize, trace?, debugLog?, keepSource, recordOutcome?, logFailure?, debugChars? })` gives `reportStep(tool, input)`, `reportDenied(tool, input, reason)` (a second report of a call the gate refused) and the `hooks` the tool_loop part takes: a success is traced, logged (the result cut at `debugChars`, default 4000) and kept as a source; a failure is logged to the console and traced as failed; a refusal and a rejected staging trace as failed; an outcome goes to `recordOutcome` when there is one. `createBackendToolOptions({ model, onUsage, showSteps, wiring, gate, allows?, served, execute, keepSource, recordOutcome? })` gives the chat options for a backend that runs its own tool loop (claude-cli): its steps shown live, the gate before each read-only call (a refusal is reported, then denied), the `served` tool groups answered on this side (a group that is disabled, or a tool in no group, declines; only a group with `asSource` keeps a source), and each result reported back (a missing file is a negative outcome, not a fault). What a tool is, the gate and the trace event shapes beyond `tool_call` stay the app's. Held by `packages/aielia/src/agent-loop.differential.test.ts`.

## Tool step summaries

`createToolStepSummaries({ inProgress, settled?, fallback? })` gives `summarize(tool, input)` and `summarizeSettled(tool, input)` over tables of summarisers by tool name (an unknown tool reads `Calling <tool>`; a tool without a settled entry reads as it did under way). `stripToolServerPrefix(name, prefix?, separator?)` gives the bare name of an `mcp__<server>__<tool>` name.

## Durable plans

```ts
const plans = createPlanStore<MyPlan>({ memory, mirror: { backend, dir: `${root}/.plans`, view: { suffix: '.plan.md', render } },
  validate, upgrade })          // MyPlan extends PlanRecordBase<MyTask>: your own extra fields are kept
const staged = await plans.stage(sessionId, draft)            // awaiting_approval, fresh planApprovalId
const active = await plans.activate(sessionId, staged)        // the app decides when; this only moves the record
const after = await plans.recordRun(sessionId, active, [{ id: 't1', status: 'COMPLETE' }], { t2: 'why it failed' })
```

- **What it does:** the stored record of a session's plan (memory, with an optional JSON file mirror that wins on load and a text view that is never read back), the state machine `drafting`, `awaiting_approval`, `active`, `done`, `abandoned`, a run folded into the tasks (`RUNNING` rests as `PENDING`, a note lives while the task stays `FAILED`, all complete is `done` and stops executing), `cancelTask` (complete and flagged, so dependents run), `editTask`, and progress: `planCompletionPct` (cancelled tasks on neither side), `computePlanPosition`, `nextPendingTask`, `formatPlanProgress`. The pure transitions (`stagedPlan`, `activatedPlan`, `abandonedPlan`, `cancelledTaskPlan`, `editedTaskPlan`, `updatePlanFromRun`) are exported on their own.
- **Record type:** the app's. The part needs `templateName`, `successCriteria`, `tasks` (`id`, `description`, `depends_on`, `status`, optional `cancelled`, `statusNote`), `mode`, `executingOnPlan`, `planApprovalId`, `updatedAt`; every other field passes through unchanged. The file layout and the memory key (`plan:<session>`) are the app's choice (`keyPrefix`, `dir`, suffixes), so an existing store keeps reading.
- **Failure:** a mirror that cannot be written or read is logged and memory is used; a wrong-shaped file is ignored. Memory errors throw.
- **Plan support (`plan-support.ts`):** `validatePlanTaskGraph` (duplicates, unknown dependencies, cycles), `verifyPlanDraft` (graph check, then one review call that never gates), `sketchPlan` (a one-shot text sketch), `personalisePlanTemplate` (a template's skeleton fitted to a request), `buildStepInstruction`, `migrateLegacyPlanRecord`, `newDraftPlanRecord`, `renderPlanFileMarkdown`, `summarisePlanTasks` and `defaultOnFlag` (a gate value is on unless an off word).
- **Not this:** drafting (the model call and prompt), the approval screen, matching a message to a task, and running the tasks stay the app's. Held by `packages/aielia/src/plan-flow-snapshot.test.ts` and `plan-store-format.test.ts`; support is `missing` in all four frameworks.

## Plan drafting

```ts
const turn = await draftPlanRevision<MyQuestion>({ client, userMessage, draft: { tasks, successCriteria, rationale },
  model, onUsage, groundingContext, checkQuestion: (q) => validateMyQuestion(q) })   // null when there is no usable draft
if (turn?.question) stageQuestion(turn.question); else if (turn?.readyForApproval) stage(turn)
```

- **What it does:** one model call (two after prose or markup, with a JSON-only reminder; a failed call is not retried) that revises the running draft for the user's message with no tools. The answer (`reply`, `tasks`, `success_criteria`, `rationale`, `ready_for_approval`, optional `question`) is read tolerantly with `parseModelJson` through `askModel`: invalid tasks are dropped, no valid task or a missing field gives null, a flag that is not a boolean is false, a malformed question or one `checkQuestion` throws on is dropped, and a question forces not ready.
- **Passed in:** the client, the range check of a question, and optionally the system prompt, JSON schema and retry reminder (`PLAN_DRAFT_*` are the defaults). The task and question types are the caller's.
- **Not this:** grounding the draft in real state, storing it, staging the question or the approval, and what a null means. Held by `packages/aielia/src/plan-flow-snapshot.test.ts` (prompt text, retries, malformed replies, questions); support is `missing` in all four frameworks.

## Plan approval

```ts
const outcome = await resolvePlanApproval<MyPlan>({ planApprovalId, decision, edits }, {
  load: () => plans.load(sessionId), abandon: (p) => plans.abandon(sessionId, p),
  cancelTask: (p, id) => plans.cancelTask(sessionId, p, id), editTask: (p, id, d) => plans.editTask(sessionId, p, id, d),
  activate: (p) => plans.activate(sessionId, p), trust: (p) => ({ ...p, trustApprovedSteps: true }) })
// outcome.kind: stale | no_decision | unrecognised | declined | approved | failed
```

- **What it does:** resolves the plan staged by the plan store. Stale (no plan awaiting approval, or another id) changes nothing; no decision or an unknown one leaves it staged; every edit is checked before any is written, cancels apply before rewordings and only `approve_with_edits` applies them; `approve_trusted` sets the app's mark through `trust` and activates; `decline` abandons. Any throw leaves the plan awaiting approval and returns the record as stored (`failed`).
- **Why not the approvals part:** the staged plan is the plan record itself (its `planApprovalId`, `mode: awaiting_approval`, one `plan:<session>` slot with a files mirror). `createApprovals` keeps a separate record per staged action, so moving it would change what is stored; it was left alone.
- **Not this:** the approval screen, leaving plan mode and the text of each outcome. Held by the plan flow snapshot gate; support is `missing`.

## Plan questions

```ts
const mode = parsePlanQuestionRouting(setting)                       // reading the setting is yours
if (shouldRoutePlanQuestion({ mode, plan, isPlanQuestion })) prompt += renderPlanStateBlock(plan)
const tasks = planTasksForRun(plan.tasks)                            // a failed step goes back to pending with its reason
```

- **What it does:** pure functions over a plan record: the routing mode (`off`, `stuck` by default, `always`), whether a plan is stuck (a failed step that was not skipped), whether a stuck plan is set aside for a message that says it does not continue it, and the texts: the recorded state with progress and why steps were not accepted, the nudge to ask about the failed step, and the stop note for a reply.
- **Not this:** the judgement that a message is a plan question or continues the plan (the classifier), and running the plan. Held by the plan flow snapshot gate; support is `missing`.

## Goal tree

```ts
const store = createGoalTreeStore<MyRecord>({ memory, memoryKey: (s) => `goals:${s}`, files, parse })   // files: a keyed record store, optional
let record = (await store.load(sessionId)) ?? emptyRecord
const chosen = await chooseGoalForMessage(record, message, (m, c) => matchGoalIdentity(m, c, client), makeThread)
const decision = reconcileSteering(record, 'never mind', 'CANCEL_CURRENT', 'IMMEDIATE', makeThread)   // note | later, a record to save, cancelCurrent
const view = goalGraphView(record)                    // read-only: visibility bucket, task counts, suggestions
```

- **What it holds:** a record with `threads` (each: id, status READY / ACTIVE / BLOCKED / PAUSED / DONE / ABANDONED, mode, tasks, sibling links, `successCriteria`, optional next-step suggestions) and a focus pointer `activeThreadId`. The app's own record type is the type parameter: the functions need only `GoalThreadBase` and `GoalGraphBase`, and `makeThread(init)` builds the app's thread (`NewGoalThread`; the key order it uses is the stored file's).
- **Scheduler:** `selectActiveThread` (a thread that has focus keeps it, else the READY thread that has waited longest), `forceActivateThread`, `focusThread` (the user's switch: READY, PAUSED or drafting threads only), `startThread` (a new goal takes focus; the old one is paused as a concurrent sibling), `syncThreadFromTaskGraph` (task statuses back onto a thread by id; DONE when every counted task is COMPLETE). These are the only writers of the pointer. At most one thread is ACTIVE.
- **Other writes:** `mintConcurrentReadyThread` (a drafting READY thread, never given focus), `abandonThread`, `addThreadSuggestions`.
- **Steering:** `reconcileSteering(record, message, scope, urgency, makeThread)` says what a mid-task message does. `classifyScopeUrgency(message, { currentGoalDescription }, llm)` (`scope-urgency.ts`) judges the message in one call and returns what `reconcileSteering` takes: a correction to the task in flight (`SAME_TASK`) is always `IMMEDIATE`, and an unusable answer gives `FAIL_SAFE_CLASSIFICATION` (`SAME_GOAL_NEW_TASK`, `DEFERRED`), which queues the message instead of switching tasks.
- **Next steps:** `proposeGoalNextSteps(thread, llm, enabled, model, onUsage, bigPicture, deps)` (`goal-next-step.ts`) proposes up to three steps for a DONE thread, each with a confidence that maps to a promotion (`high` auto, `medium` pending confirmation, `low` session only); `proposeTurnNextSteps` does the same at the end of a turn, ordered most confident first and never persisted. With `enabled` false, or a thread not DONE, no call is made; a failed call gives an empty list. `buildNextStepContext({ transcript, currentExchange, goalGraph, focusThreadId, sources })` builds the bounded bigger picture (last 8 messages, 8 goals, 8 tasks each, 12 steps). The goal record and sources are read structurally, so the app's types pass in; `deps` fixes the clock and ids.
- **Matching:** `matchGoalIdentity` (one model call; no match on a failure, an unknown id or an ambiguous answer) and `chooseGoalForMessage` (match focuses, no match starts a thread, no open thread means no call). `GOAL_MATCH_PROMPT` is the default question.
- **Store:** `createGoalTreeStore` keeps the record in memory and optionally as a file (the file wins on load; a corrupt file is logged and ignored); `migrateLegacy` builds a record from older state once.
- **Effects:** the store writes memory and the file; everything else returns a new record and writes nothing. Time and ids come from `Date` and `crypto.randomUUID`.
- **Not covered:** the plan record, the flag that switches suggestions on, and any screen.

## Harness turn

```ts
const outcome = await runHarnessTurn({
  sessionId, objective: message, successCriteria: ['Respond helpfully.'],
  checkpointStore, memory, experienceStore,
  options: () => buildRunOptions(),          // your hooks and flags; built inside the guarded section
  proposer: (toolCtx) => stepOneIteration(toolCtx),   // or () => draftReply
  onCheckpoint: (cp) => showProgress(cp),
  keepCheckpointOnError: (err) => err instanceof EscalationHalt && hasQuestions(err),
})
if (outcome.status === 'paused') keep(outcome.checkpoint)   // the next call resumes it
```

- One run per session: run id `turn:<sessionId>`, checkpoint `harness-checkpoint:turn:<sessionId>`, counter `resume-attempts:<sessionId>` (all three formats are what Aielia already stores).
- Before a resume the counter goes up; a resume that returns clears it. A checkpoint found with the counter at the cap (`RESUME_ATTEMPT_CAP`, 2) is discarded (`onCheckpointDiscarded`) and the turn starts fresh.
- A paused result keeps the checkpoint. Completion, or a throw, deletes checkpoint and counter, unless `keepCheckpointOnError` says to keep it. The error is rethrown unchanged, an `EscalationHalt` included.
- `options` stays the app's: the part adds `runId`, `experienceStore`, the proposer, and `onCheckpoint`/`onLayerActivity`/`onVerification`, which keep what they are given and then call the same hooks of `options`. It makes no model call itself.
- `discardPausedHarnessRun({ checkpointStore, memory }, sessionId)` drops a paused run.

## Versions

Saved versions of a text. `addSnapshot(list, snapshot, rules)` adds one and drops, for each `RetentionRule { match, max }`, the oldest matching ones beyond `max`; a snapshot no rule matches (a published one) is kept for ever. `restoreVersion(list, index, { present, rules, restore })` makes an older snapshot the working state: the app builds `present` (the state now, labelled by the app) and says in `restore` what carries over; `present` is added first under the same retention, nothing is rewritten, and an unknown index is `{ ok: false, reason: 'No version N.' }`. `relabelSnapshot`, `freezeDeep` and `frozenCopy` (a snapshot cannot change afterwards). `diffLines`, `isLargeChange` (5 changed lines and 40% of the longer text), `inlineDiff` and `diffForDisplay` are the text diffs. Restore approval: the feature `RESTORE_NEEDS_APPROVAL` (`restoreNeedsApproval`, default off); when the app turns it on, `stageRestore(list, index, presentText)` gives what to show and a fingerprint bound to the version and the text it will replace, and `restoreApproved(...)` is true only for that fingerprint. What a snapshot holds is the app's type. Stored form is the app's; Write keeps its `versions/NNNN.json`.

## Keyed queue

`createKeyedQueue()` runs `run(key, task)` after every earlier task of the same key has settled (a failure does not stop the next); different keys run together. `pending(key?)` counts waiting and running tasks, `idle(key?)` resolves when they have settled. `serializeByKey(object, { keyOf, readOnly, queue })` wraps every method: the key is `keyOf(method, args)` (default the first argument when a string; none means the call runs at once), `readOnly` (a set, a list or a test) names methods that never wait, there is no built-in list. The object's calls on itself are not queued again, so a step that calls another cannot wait on itself. In memory, one process; a finished key leaves nothing behind.

## Source passages

`fingerprintPassage` (white space does not count; the algorithm is part of stored data and must not change), `parseLineRange`, `sliceLines`, `excerptFor`, `parseRepoFileLink` (github.com blob links and raw.githubusercontent.com, with an `#L10-L20` fragment), `documentFormatForFile`, `sourceKindForFile`. `withPassage(source, text, now)` stores a newly read text (cut to the lines the source keeps) as current; `recheckPassage(source, result, now)` marks it current, changed (the stored passage stays) or unreachable; `acceptNewPassage` replaces the stored passage. `passageExcerpt(passage, claim, quote)` is the part of a passage to show beside a claim (the check's quote if the passage holds it, `passageHasQuote`, else the piece sharing most of the claim's rarer words; it judges nothing). `renderSources(sources, budget, ownKinds)` is the text for a model: each source cut to its share of the budget, every passage wrapped as untrusted except the `ownKinds` (default `say_so`), an address defanged. The app fetches and stores.

## Long documents

A long file is kept whole by the app and only some of it is sent. `splitPassages(text)` cuts it into passages of up to 2,000 characters; `pickPassages(documents, questions, budget)` ranks them by the words shared with the latest questions (BM25, newest question first), always keeps each opening and fills the rest of the budget with passages spread over the whole; `renderDocumentPassages(documents, questions, budget)` is the text for a model (default 40,000 characters), wrapped as untrusted and saying how many parts are shown. It is retrieval by words, not a reading of meaning: a paraphrase or a translation finds nothing, and a request about the whole document sees a sample.

## Document export

`exportDocument(format, markdown, { name, title, generator, aiGenerated })` gives `{ name, mime, data }` for `markdown`, `html` or `word` (.docx, zipped here without a library). `markdownToHtml`, `markdownToDocx` and `parseMarkdown` are the steps. HTML in the text is escaped; only web, mail and relative links are kept. Saving the file is the surface's.

## Claim check

`checkSupport({ claim, context, sources }, ask, { ownKinds })` asks one question with the passages wrapped as untrusted (`claimCheckInput`) and reads the answer: `checked` with the verdict, the reason and the fingerprints it ran on, plus a `quote` when the answer's quote is in a passage word for word; `not_checked` for a model that failed or gave no usable verdict, `no_sources` when no source has text. A claim backed only by `ownKinds` sources reads `partly_supported`. `checkCurrency(claim, check, sources)` is `current`, `not_checked` (no record, or the claim text changed) or `stale` (a source changed, went or is unreachable). The prompt, the model and the call type are the app's, inside `ask`.


`effectiveClaimStatus(claim, sources)` is what a claim's source status may be shown as (a stored verdict counts only while `checkCurrency` says `current`). `claimReadiness(claims, sources)` is `{ unsourced, doubtful }`: factual claims with no source, and factual claims whose shown status is stale, not supported, contradicted, partly supported or never checked.

## Version change

`summarizeVersionChange(from, to)` is what changed since the version before, short enough for one history line: `{ first, added, removed, sections, claims, sources }` (lines added and removed, headings of sections whose text changed, claims whose shown status changed, sources added, changed or removed). `from` is undefined for the first version. `compareClaimStatuses` and `compareSources` give the lists the counts come from. Sections are matched by heading, claims by their quote, sources by id. Pure; no model.

## Text selection

`expandSelection(text, range, { wholeArticle, headingsOf })` is the next larger unit around a selection (sentence, paragraph, section, article); `unitOfSelection` is the unit a selection is. `autosaveStep(prev, next, lastSentenceStart, { headingsOf })` says when to save a version while the writer types (`after` a finished sentence or heading, `before` when the writer leaves a sentence). `headingsOf` defaults to `parseHeadings` (ATX headings outside fenced code, with a lead section); an app with other headings passes its own. Pure.

## Text sections

`reconcileHeadingSections(previous, markdown, { freshReview, newId?, headingsOf? })` gives the sections of a text from its headings, matched to the earlier ones: a section keeps its id when its heading and level are unchanged, or when it is the one heading renamed in an otherwise unchanged outline (two or more changes are not paired). It returns `{ sections, kept, created, removed }`; `removed` are earlier sections that matched nothing, reported, never dropped silently. A kept section keeps its `purpose` and `review`; a new one gets `freshReview`; `parentId` is the nearest earlier heading of a lower level. `nextSectionId(taken)` (s1, s2 ...) is the default id. `titleFromSections(sections)` is the first top-level heading with words in it. `sectionAt(sections, position)` is the section that holds a position (the latest start wins, so a subsection over its parent). `markItemsUsed(items, ids, { stateField, state, whereField?, where? })` marks the listed items as used and says which section they went into, keeping what they had when there is none. Pure.

## Id migration

`migrateIds(meta, { list, prefix, make, follow? })` gives the ids of one list kept in an old form (`wc3`: the prefix and a number) the new form `make(n, meta.id)` (`wc3@a-1a2b`), and rewrites the fields that hold them (`follow: [{ list: 'suggestions', field: 'commentIds' }]`). It is a `settle` step of `defineFormat`: the format version does not change. Safe to run again: an id already in the new form stays, a new id that is already taken keeps the old one, and when nothing is renamed the same object comes back. Pure.

## Quoted records

`followQuotedRecords(records, markdown, { quoteField, positionField, keptField? }, { dropGone? })` follows records that quote the text (a claim) through an edit with no model: a record whose quote is no longer in the text and that is not kept (`keptField` true) goes with its sentence (its id is in `gone`), and the others get their position moved to the occurrence of the quote nearest where it was (unchanged when it is nowhere). `dropLinksTo(links, ids)` takes out the links that end at a dropped record. `dropStaleProposedLinks(links, changedSectionIds, { originField, proposed, sectionType })` takes out the proposed links between two sections of which one changed; confirmed and drawn links stay. `changedSectionIds` (text sections) says which sections changed. Pure.

## Text comments

`addTextComment(comments, markdown, range, text, make)` adds an open comment on the selection or the sentence under the cursor; `make` builds the app's comment from the trimmed text and `{ start, end, quote }`, so the record is the app's. `refreshTextComments` follows each comment's quote through an edit; a comment whose text is gone is marked `outdated` and kept, and found again if the text returns. `commentsOverlapping(comments, range)`. Pure.


## Intent classifier

`classifyIntent({ client, message, system, schema, read, failSafe, model?, onUsage?, signal? })` is one structured model call for a message whose answer has many fields. `system` and `schema` may be functions (run inside the guarded call). `read` returns the classification or `null`; any failure of the call, the JSON or `read` gives `failSafe(cause)`, never an answer that looks safe. A stop throws `TurnAbortedError`.

- `failSafeRisk(reason, cause?, explain?)` gives `{ riskLevel: 'UNKNOWN', riskReason, requiresApproval: true }` for the failed classification; `toTaskRiskLevel` maps `UNKNOWN` to `HIGH` for a task graph. `buildIntentPrompt(system, context, ...notes)` joins the prompt and the notes.
- Readers: `readIndexList(value, max)`, `readTrimmedStrings(value, limit)`, `readOneOf(value, allowed, fallback)`; `sanitizeTaskDependencies(tasks)` (first of a repeated id, no dangling or self dependency, listed order on a cycle) and `hasDependencyCycle`.
- Retrying a stalled call is the client policy's job. Support in the four frameworks: missing.

## Reply audit

`auditReply(input, client, prompts, { model?, onUsage?, checkNonAnswer? })` checks a reply against the record: two calls at once, a third on a disagreement, a category stands on two votes, a failed check never flags. `input.actions` (the applied-action record, an empty list for none) is required: without it the call throws `ReplyAuditError`. `prompts` are the app's two prompts (`audit` answers the six boolean keys of `ReplyAudit`, `responds` answers `{"respondsToMessage"}`).

- `replyAuditNotice(audit, actions)` and `auditRetryNudge(audit, recorded, userMessage?)` give the notice and the one automatic retry message; `AUDIT_NUDGE_PREFIX` starts every retry message.
- `createActionRecordFormat(marker)` gives `suffix`, `contains` and `strip` for the block the system appends to a stored reply; the marker is the app's stored format. Support in the four frameworks: missing.

## Reply grounding

`checkReplyGrounding({ question, reply, sources }, llm, model?, onUsage?)` (`reply-grounding.ts`) compares a finished reply with the raw text its tools returned, in one bounded model call. A source is `{ tool, target?, excerpt? }`; only sources with text count, and each is wrapped as outside content. The model recomputes any arithmetic itself instead of trusting a figure a source states about itself, and answers `grounded` or `ungrounded` (with one sentence in `discrepancy`). With nothing to compare (no source text, an empty reply) or a failed or unreadable call the result is `not_checked`, never a guessed `grounded`: a check that could not run must not upgrade a reply to verified. `GROUNDING_SYSTEM_PROMPT` is the prompt. It reports; what a verdict changes and whether the check is on are the app's. It is a check of the reply, not a layer of the harness. A design asks for it with the turn's `grounding` option and a `grounding` stage.

## Turn sequencer

`runTurnStages(design, handlers, state)` runs `design.stages` (`{ id, pauses? }`) in order. Each handler is `async (state) => proceedTurn() | finishTurn(result)`; it may change `state` for later stages. An error is rethrown unchanged; a turn no stage finishes throws `TurnSequencerError`. `checkTurn` lists the mismatches between design and handlers (run first), `turnPauses` the statuses where a turn may wait.

- `createUsageAccumulator()` and `addUsage(base, usage)` add the usage of a turn's model calls (cost and cached tokens appear once reported).
- No tracing, abort check or retry between stages: clean-up that must run on an error belongs inside the stage. Support in the four frameworks: missing.

## App assembly and names

```ts
const buildOptions = defineAssembly<Config, Platform, Options>({
  base: (config, platform) => ({ llmClient: platform.llmClient, model: config.model ?? 'default' }),
  gates: [{ feature: 'spendCap', apply: (config) => (config.limit !== undefined ? { spendCap: { limit: config.limit } } : undefined) }],
})
const options = buildOptions(config, { llmClient, features: { spendCap: true } })   // undefined keys are left out
const names = appNames(identity)   // names.storageKeys('cfg') -> ['aielia:cfg', 'personal-assistant:cfg']
const prompts = await loadPrompts({ system: 'prompts/system.md' }, readText)
```

- **Outputs:** the options object; `AppNames` (data folder, earlier data folder, storage namespace and keys, `envName`); the text of each prompt file.
- **Effects:** none. A surface supplies the client, storage and tools; its feature preset is plain data.
- **Failure:** `loadPrompts` throws `PromptMissingError` naming the prompt and file. Environment pins belong to the settings table (`defineSettings`), not here.
- Aielia's `buildAssistantOptions` is this part with Aielia's table; the parity test snapshots which keys each surface passes.

## Connection sharing

```ts
const sharing = createConnectionSharing({ store: localStorage, chatKey: 'app.chat.config', otherKey: 'app.write.connection', seededKey: 'app.settings-shared', providers: ['anthropic', 'openai'] })
sharing.connectionFromChatOnce()   // the other screen's first start: the chat page's connection, copied once (a marker records it)
sharing.seedChatFromOther()        // the chat page's first start: the other screen's connection, only when the chat page has none
sharing.connectionFromChat(saved)  // the connection in a chat page's saved settings, in the other screen's shape
```

A page that already has its own connection is never touched. A store that throws reads as nothing found; no error reaches the caller. The keys and the shape of the chat side are the app's.

- **Outputs:** an `OwnConnection` (provider, key or model proxy address with its token, page-reading proxy, search key, repository token) or nothing; the chat side's settings object, written once.
- **Effects:** reads and writes the key-value store the app gives it, nothing else.
- **Failure:** none reaches the caller; a failing store reads as nothing found.
- Aielia's `shared-settings.ts` is this part with Aielia's keys; the stored values are the bytes it wrote before.

## UI preferences

```ts
writeFlagPref(localStorage, 'app.drawer.open', true)    // stored as '1'
readFlagPref(localStorage, 'app.drawer.open')           // true; a failing store reads as false
const id = rememberedId(localStorage, 'app.sessionId')  // made once, kept
isFirstRun(persisted, pinned, ['llmBackend', 'apiKey'], ['llmBackend', 'proxyUrl'])   // never chosen and nothing pinned
formatElapsed(65)                                        // '1:05'
```

- **Outputs:** a boolean, an id, a clock text.
- **Effects:** reads and writes the key-value store the app gives it.
- **Failure:** none reaches the caller; a failing store reads as off, or gives a fresh id each time.

## Sample mode

```ts
const sample = createSampleMode({ backend: 'sample', message: 'This is only a sample' })
const llm = sample.llm()                  // every call throws the message
sample.answer()                           // { reply: 'This is only a sample.', model: 'sample' }
chooseDataSource({ sample: false, liveAvailable: false, fallbackToSample: true })   // 'sample'
```

- **Effects:** none; nothing leaves the machine. The invented data and its text are the app's.

## Doctor

```ts
const checks = await runDoctor([
  { label: 'proxy', run: () => checkHttpHealth(url, { fetch, display: redactUrlCredentials(url) }) },
  { label: 'claude', run: () => checkCommand('claude binary', probe) },
])
console.log(formatDoctorReport(checks))   // "  ✓ ..." / "  ✗ ... — reason" / "  ! ..." for a warning
summarizeDoctor(checks)                   // { pass, warn, fail, ok }
```

- **Effects:** the GET of `checkHttpHealth` and the probe file of `checkDirectoryWritable`; the spawn and the stat are the platform's, passed as probes.
- **Failure:** failures are results (`ok: false` with a reason). A throwing item becomes a failure named by its label.

## Log redaction

```ts
redactUrlCredentials('https://u:pw@h/x?key=1')   // 'https://***:***@h/x?key=***'
const redact = createRedactor([{ name: 'bearer', pattern: /Bearer (?<secret>\S+)/ }])
redact.line('call https://u:p@h with Bearer abc')
```

- **Failure:** none. A secret that no pattern describes is not found.

## Command table

```ts
const rows: CommandRow<'cli' | 'gui'>[] = [
  { name: '/clear', usage: '/clear (/new)', description: 'Start over', surfaces: 'cli-only', reason: 'a button does it', aliases: ['/new'] },
  { name: '/why', usage: '/why', description: 'Explain the last turn', surfaces: 'both' },
]
checkCommandTable(rows)             // [] when sound; else repeated names, colliding aliases, missing reasons
commandsFor(rows, 'cli')            // the rows a surface has; help is made from these (app-node `formatCommandHelp`)
dispatchKeysFor(rows, 'gui')        // ['/why']: the keys a surface must handle, aliases included
matchCommand(rows, '/memory forget digest 3', 'cli')   // { row, args: '3' }: longest matching name; undefined for a message
```

- **Surfaces:** `both`, or `<surface>-only` with a `reason` (the table does not check the surface name beyond the type). The surface names are the type parameter.
- **Not covered:** the handlers (each surface runs its own and renders what shared code returns) and help formatting (app-node).
- **Failure:** none. `checkCommandTable` reports; it does not throw.

## Command handlers

```ts
const blocks = await runConfigCommand(['set', 'model', 'x'], { keys, isKey, pinnedBy, listing, parse, validateSet, validateReset, save, confirm, reload, describeError })
await runLayersCommand(['off', 'id'], { choices, listing, withChoice, save, reload, isPinned, warnings, describeError })
routeMemoryCommand(['archive', 'restore', '2'])   // { kind: 'archive_restore', selector: '2' }
parseCliArgs(process.argv.slice(2))               // repl | version | help | update
```

- **What it returns:** `runConfigCommand` and `runLayersCommand` return the text blocks to show, in order (a listing, a usage line, a refusal, the confirmation). The surface prints them; it reads the line and draws, nothing more. `routeMemoryCommand`, `routeConsolidateCommand`, `parseModelCommand`, `parseProjectCommand` and `parseCliArgs` turn the words into a typed request the surface runs against its own memory or settings.
- **Ports:** the settings store (`save`, `reload`, `validateSet`, `validateReset`), `confirm` for a reset, and `describeError`, which names the errors that are the user's to read; any other error is thrown.
- **Effects:** only what the ports do: a save and a reload after a change, one `confirm` before a reset.
- **Failure:** a refusal is a block of text, not an exception. An error `describeError` does not name is rethrown.

## First-run flow

```ts
const result = await runFirstRun(
  { providers, copy: { appName, welcome, skipped, noKey: (id) => [...], saved: (name) => [...] }, patchFor: (id, key) => ({ llmBackend: id, apiKey: key }) },
  { ask, log, testKey, save },   // prompt port: a terminal, or a form feeding `firstRunAnswer`
)                                // { outcome: 'skipped' | 'no_key' | 'saved', patch? }
```

- **State machine:** `firstRunStart`, `firstRunAnswer(state, answer)` and `firstRunKeyTested(state, result)` each return `{ state, lines, ask?, testKey? }`: what to show and what to ask next. A form drives them the same way; `runFirstRun` is the loop for a terminal.
- **Rules:** choose a provider (Enter or a number out of range skips), paste a key (cleaned, shape-checked offline, tested live when `testKey` is given), three attempts, then `no_key`. `unverified` lets the user continue.
- **Effects:** `save` is called once with the patch, only on `saved`. Nothing else is written. Whether to run at all (already configured, not interactive) is the caller's decision.
- **Failure:** a throwing port throws.

## Provider and key setup

```ts
cleanApiKey(' "sk-..." ')                       // strips whitespace and wrapping quotes
checkApiKeyFormat({ rule }, key)                // null, or a message: empty, spaces, other provider's prefix, too short
await testApiKey({ name, test: { url, headers: { Authorization: 'Bearer {key}' } } }, key, fetch)   // valid | invalid | unverified
hasCredentials(config, { anthropic: 'apiKey', proxy: 'authToken' })   // a backend not listed needs none
isKeyMissing(requiresOwnKey(env, 'VITE_REQUIRE_KEY'), isDesktop, hasKey)
```

- **Effects:** `testApiKey` makes one GET (10 s limit) through the `fetch` given.
- **Failure:** `testApiKey` never throws: no answer is `unverified`, 401 and 403 are `invalid`, other statuses `unverified`.

## Consent gate

```ts
const store = createStorageConsentStore(localStorage, 'app.termsAccepted')   // or app-node `fileConsentStore(path)`
await runConsentGate({ store, version: TERMS_VERSION, canAsk: isInteractive, show: async () => { /* print, wait for Enter */ } })
```

- **Rule:** the gate is passed when the store holds exactly this version; a new version asks once more. The text is the app's.
- **Effects:** one `write(version, acceptedAt)` after `show` resolves.
- **Failure:** a store that cannot be read counts as not accepted; one that cannot be written is ignored (the gate returns next start). A session that cannot be asked is never shown the notice.

## Claude command protocol

Pure functions for the local `claude -p` command. `buildClaudePrompt(messages)` gives `{ systemPrompt, prompt }`: system messages joined (a fallback text when there are none), earlier turns framed as a block of things really said, a single message bare. `buildClaudePlainArgs` (no built-in tools, no MCP servers, one JSON result) and `buildClaudeStreamArgs` (stream-json, one MCP config, permission prompts skipped) put the prompt after `--` so one starting with `-` is not read as an option; `buildClaudeMcpConfig` writes the config for one server named `file-tools`.

- `parseClaudeCliOutput(stdout)` gives `{ reply, usage?, model? }`: cache tokens are counted inside `inputTokens`, the main model is the one of `modelUsage` with the most input, text that is not JSON is the reply. `claudeFailureMessage(stdout, stderr, code)`: stderr, then the `result` of an error object, then the exit code (a `claude` that does not know `--setting-sources` is told to update). `stripJsonCodeFence` takes off a fence around the whole reply only.
- `createClaudeStreamReader(onToolStep?)`: `push(text)` for each chunk, `finish()` for the last `result` line (reads a final line with no newline), `peekResultLine()` for the failure path. A line that is not JSON is skipped.
- `answerClaudeToolGate(requestLine, handlers)` gives the reply line to one request of the read-only tool gate: a proposal `{tool, input}` gets `{decision}`, a result report `{kind:'result'}` is acknowledged, `{kind:'execute'}` gets `{handled, text?, error?}`. It fails open: an unreadable request, no handler, no tool name or a handler that throws all answer `allow` (an execute error is reported to the model, never retried over the real network). Support in the four frameworks: missing.

## Claude command client

`createClaudeCliClient({ runner, cwd, claudePath?, model?, gate?, tools? })` is an `ILLMClient` over `claude -p`. `runner` (`ProcessRunner`) starts the command with no input in `cwd` (a folder with no project files); `gate` (`ToolGateHost`) listens on a loopback port and hands each request line to the part, which answers it. `callChatSync` is a plain call. `callChatStructured` without tools is the same with the fence taken off when `structuredOutput` is asked for; with tools it writes the `--mcp-config` from `tools` (a `ClaudeToolSurface`: `available()`, `workspaceRoot()`, `server()`, `env()` and an optional `afterCall()` that may return a response of its own, such as an action the tool server staged), adds `TOOL_GATE_PORT`, reports each tool call through `onToolStep`, puts each read-only call to `onToolProposal`, and closes the gate when the call ends. An aborted signal kills the process.

- Node ports are in app-node (`createNodeProcessRunner`, `createNodeToolGateHost`); a desktop shell supplies its own runner. The app owns the tool server and its environment.
- For developer testing only, as the app's client. Support in the four frameworks: missing.

## Claude command host client

`createClaudeHostClient({ host, fileTools?, unavailableMessage?, stagedResponse? })` is the same `ILLMClient` for a desktop shell whose native side builds the arguments, starts `claude` and keeps the tool server (so there is no process to start from this side). `host` (`ClaudeHost`) has `runPlain`, `cancel`, `newRequestId` and `runWithTools`; the prompt, the reading of the reply, the fence stripping and the abort rule are the shared protocol. A tool call is refused unless `fileTools`; an action the tool server staged becomes the app's response through `stagedResponse`. chat-ui's Tauri client is this over `invoke`/`listen`. For developer testing only. Support in the four frameworks: missing.

## View text

```ts
formatTimestamp(message.date)                 // "today 09:35", "yesterday", "6 Oct 2026"; a bad value comes back unchanged
searchSnippet(hit.content, query)             // one line around the first query word
highlightSegments(hit.content, query)         // [{ text, match }]: draw the matches bold or marked
clipAtWord(stripMarkdown(text), 200)
formatLivenessLabel(Date.now() - since, hasProgress)   // "Thinking…", "Working… 42s"
timestampedFileName('transcript', 'md')       // "transcript-2026-10-07T12-34-56-789Z.md"
```

- **Effects:** none. **Failure:** none. `formatTimestamp` uses the local time zone.
- **Not covered:** the words of a surface (role names, labels) stay with the app.

## View state

```ts
class StatusBridge extends SettableViewStore<string[]> { constructor() { super([]) } }
useSyncExternalStore(store.subscribe, store.getSnapshot)
const kind = classifyLogBlock(text, streamOpen, 'stdout', { planPrefix, assistantPrefix: 'Aielia>', toolPrefixes })
```

- **Rule:** `stderr` is `error`; then plan prefix, then an open stream or the assistant label, then a tool prefix, else `system`. `stripLeadingLabel` removes a label and the blank line before it.
- **Effects:** `set` tells every listener, once each. **Failure:** a listener that throws throws from `set`.

## List view

```ts
const rows = groupListRows(items, (i) => todayOrEarlier(i.date, now), (i) => i.id)
const { start, end } = windowRange(scrollTop, viewportHeight, rowHeight, rows.length)
const next = nextActive(rows, active, 'ArrowDown')      // skips header rows
const ids = rangeKeys(rows, anchor, active, (item) => item.id)
```

- **Generic:** over any item type; a header row is part of the row sequence, so a window counts it. `scrollToRow` gives the scroll that shows a row with the least movement.
- **Effects:** none.

## Gesture log

```ts
settleSheet(fractionCovered, velocity)        // 'closed' | 'half' | 'full'
swipeOutcome(dx)                              // 'archive' (right) | 'later' (left) | null under 80 px
const { log: next, undone } = undoSwipe(log)  // reverse `undone` at the provider
stepTodoFlow(startTodoFlow(queue), 'approve') // 'edit' holds the item until 'done-edit'
```

- **Effects:** none; every function returns a new value. Reversing a swipe is the caller's.

## Responsive layout

```ts
layoutFor(window.innerWidth)                  // 'phone' < 640 <= 'tablet' < 960 <= 'desktop'
layoutFromMedia((q) => window.matchMedia(q).matches)
clampSide(dragPx, roomPx)                     // 260..640 by default
readerPlacement('desktop', width, sideWidth, railPinned)   // 'beside' | 'below' | 'replace'
sideRoom({ area, taken: [railPx, otherPx], keep: mainPx }) // what a dragged column may take
pickSideTab({ tab, open }, id, { wide, fixed })            // the rail after a click
sideTabOn({ tab, open }, id, fixed)                        // whether its button shows as on
```

- **Numbers:** `DEFAULT_LAYOUT_METRICS`; every function takes a `LayoutMetrics` to change them. No media test reads as a phone.

## Text edit buffer

```ts
const rows = wrapDraftIntoRows(value, columns - 4)
const { row, col } = offsetToRowCol(rows, cursor)
setCursor(rowColToOffset(rows, row - 1, col))   // one row up, same column
computeViewportStart(prevStart, row, rows.length, maxRows)
```

- **Rule:** wrapping is by character; a wrap boundary puts the cursor at the start of the next row, a real line end keeps it. Home and End work on the logical line.
- **Effects:** none.

## Self-update

```ts
const code = await runUpdate({ manifestUrl, releasesApiUrl, tagPrefix: 'app-v', assetPrefix: 'app-', files: createNodeUpdateFiles(), cache: createFileUpdateCache(dataDir),
  currentVersion, isSea, platformKey: 'linux-x64', platform: 'linux', execPath: process.execPath, log })
const latest = await checkForUpdate({ ...sameSource, cache, currentVersion })   // passive, throttled, never throws
```

- **Rule:** https only (a redirect that ends on http is refused); the hash in the manifest is the trusted one and the sidecar next to the binary is a cross-check (a manifest entry without a hash is refused; only the release-list fallback uses the sidecar alone); the file is hashed again from disk before it is installed; no checksum means no install.
- **Effects:** one download, then one atomic replace of the binary. A failed run removes the temporary file and leaves the old binary in place.
- **Failure:** `runUpdate` returns 1 and says why; `checkForUpdate` returns nothing. The URLs, tag and asset naming and wording are the app's.

## Advisor surfaces

```ts
checkCapabilityGrant(surface, ['layer_flag'])      // { ok } or { ok: false, reason }
checkSurfaceValue(surface, true)
isKernelPathIn(KERNEL_PATHS, 'packages/app/src/tool-policy.ts')
```

- **Rule:** a change uses only the scopes its surface declares; a value fits the schema; a kernel path is never a surface; only listed core keys are open.
- **Not here:** consent, what is collected, redaction and sending. Those are the app's and stay off until the user turns them on.

## Turn ports

```ts
const goalThread = await selectGoalScope(goalPort, sessionId, selectActiveThread)          // saves the tree only when the choice switched
const inForce = await applyStandingConstraints(sessionPort, sessionId, classification)     // lift first, then record the lasting rules
const taken = await routeActivePlanMode({ session: sessionPort, sessionId, threadId, draft: () => loop.draftTurn(...) })
const entered = await routePlanAutoEntry({ enabled, planActive, planShaped, session: sessionPort, sessionId, threadId, onEntered, draft })
```

- **Ports:** `PlanPort<P>` (load, save, createDraft, abandon), `GoalPort<R>` (load, empty, save) and `SessionPort` (append a message, plan-mode state, standing rules). The record types are the app's; the ports need only the base fields.
- **Stages:** each helper returns the turn's result, or `undefined` when the ordinary pipeline carries on. A drafting call that answers `{ fallThrough: true }` is the same as `undefined`.
- **Rules:** a lifted rule goes before a stated one, so a rule restated in the same message survives; a classifier that omits `lastingConstraints` keeps every stated rule.
- **App side:** the adapters over its stores and the order of its stages.

## Plan drafting loop

```ts
const loop = createPlanDraftingLoop({ plans, session, asks, results, texts, isCancel, seedFromTemplate, draft, ground, verify, stageForApproval, checkAnswer, formatAnswer, batchOf, newId, now, onPlanUpdated, onAsk })
await loop.draftTurn(sessionId, transcriptKey, message, onUsage, seed?, threadId?)   // a result, or { fallThrough: true }
await loop.isPendingAsk(id); await loop.resolvePendingAsk(sessionId, transcriptKey, id, answer, onUsage)
```

- **One revision per message** with the draft call; a seed applies only to a fresh draft; a from-scratch seed is grounded when `ground` is given.
- **A ready draft** is verified (a dependency-graph problem is reported and nothing is staged; a failed review gives no notes) and handed to `stageForApproval`.
- **A question** the model cannot settle is staged under `plan-ask-pending:<id>` and `plan-ask-session:<session>` in `asks` (stored format unchanged); only its own session can answer, an answer that does not fit keeps it staged, and a good answer is the next draft's message.
- **Cancel** abandons a drafting or awaiting-approval plan, drops a staged question and leaves plan mode. A fresh seeded draft whose first call fails leaves plan mode and falls through.
- **App side:** the result shapes and the words (`results`, `texts`), the cancel phrase, template seeds, the model calls and the approval step.

## Reply audit stage

```ts
const outcome = await runReplyAuditStage(result, {
  userMessage, recorded, commandOutputCount, isCorrection, forgedRecord,
  runAudit: (onUsage) => auditReply(input, llm, prompts, { onUsage }),
  budget, retryTurn: (nudge) => runCorrectionTurn(nudge), acceptCorrection: (r) => r.status === 'ok',
  recordSpend, note, markCorrection,
})                                                       // { kind: 'retried', result } | { kind: 'kept' } | { kind: 'continue' }
```

- **What it does:** audits the delivered reply, appends the user notice to `result.auditNotice`, and when the finding earns it runs one correction turn under a bounded retry budget. Without a retry the audit's usage is folded into `result.usage`.
- **Retry rule:** a first reply is corrected for any finding with a nudge; the reply to a correction only when it is itself an announcement or a non-answer; never past the budget.
- **Failure:** a correction that throws, or that comes back unfinished (`acceptCorrection` false), never replaces the delivered reply: `kept` is returned, the notice is on the result, and the spend of the flagged turn and its audit was recorded before the retry ran.
- **App side:** what was recorded, how a correction turn runs, the debug log, the stream marker and closing the turn on `kept` stay with the app.

## Turn guard

```ts
const guard = createTurnGuard()                      // guard.gate goes to gateLlmClient(client, guard.gate)
const admission = await admitTurn({ exempt: isResume, check: () => spendCheck(sessionId) })   // { allowed, reason? }
const result = await guard.run(signal, async (start) => {
  const out = await start(() => runTurn())           // raced against the signal
  return out
}, { onStopped: () => cancelledResult, onError: (err) => log(err) })
```

- **Spend check:** `admitTurn` does not ask the check for an exempt turn (a resume after an approval, a correction of a reply already given). A refusal is a result with its reason; no model call is made.
- **Stop:** a stopped turn ends at once with `onStopped()`; its work is left to finish, its later model calls are refused (the gate stays armed until the work ends), and the next `run` waits for it at most `STOPPED_TURN_GRACE_MS` (10 s, or the `createTurnGuard` argument). Any other error goes to `onError` and is rethrown unchanged.
- **Correction retry:** `createRetryBudget(max, initial?)` (`reset`, `remaining`, `take`), `mayRetry({ isCorrection, retryAgain, remaining })`, and `attemptCorrection(attempt, accept, { onThrew, onUnfinished })`, which returns the accepted result or nothing so the delivered answer stays.
- **Usage:** `sumUsage([...])` adds usage records, skipping missing ones; `foldUsage(base, extra)` adds extra calls to a turn's own usage.
- **Entry and log text:** `classifyTurnEntry` says from a call's own fields whether it is a gate retry, a new message or starts a fresh message for the correction budget; `appendNotice`, `cacheNote` and `replyLogLine` are the text helpers.
- **Not here:** the ceiling's figures, what the turn does, what a correction says, what is logged. One turn at a time per guard. Support in the four frameworks: missing.

## Transcript index

```ts
await appendIndexedMessage(memory, sessionId, { role: 'user', content })     // transcript:<session> += message; transcript-msg:<session>:<n> written
const hits = await searchIndexedMessages(memory, 'dentist', 10)               // ranked, across sessions
void backfillMessageIndex(memory)                                             // once per store, never awaited by a turn

const summarize = createSemanticSummarizer(llm, () => ({ model, onUsage }))   // the port a fold calls
const folded = await compactTranscriptSemantic(stored, summarize)            // null from it = each message cut to a preview
```

- **Keys:** `transcript:<s>` (the conversation, the one source of truth), `transcript-msg:<s>:<n>` (`{ sessionId, role, content, at }`), `transcript-msg-count:<s>` (the next `n`), `message-index-backfill-version`. `n` comes from the counter, not from the transcript length, because a fold shortens the transcript.
- **Best effort:** a failed index write goes to `onError` and is not thrown; a lost entry only costs search recall. A search the store fails gives no results.
- **Summariser:** one bounded call with the older messages as JSON (long ones shortened in the middle), `{ summary }` back, cut to 8000 characters; null on an error, an empty answer or an input over 80000 characters.
- **Not here:** which messages are older and when to fold (`compactTranscript*`), whether a message is stored at all, the flag that turns the summary on. Support in the four frameworks: missing.

## Session store

```ts
const store = createSessionStore(memory, { model: () => model, spend: { config: cap, check: checkSpendCap },
  skipUserMessage: isNudge, assistantText: (text, record) => text + suffix(record), fold, aboutToFold, onError, checkpoints })
await store.appendMessage(sessionId, `transcript:${sessionId}`, { role: 'assistant', content, actionRecord })   // transcript + index entry
const turn = await store.loadAndFoldTranscript(sessionId, summarize, flush)    // read, fold, write back only when something was folded
await store.recordStandingConstraints(sessionId, ['No tabs']); await store.liftStandingConstraints(sessionId, [1])
const notice = await store.firstUnseenNotice(sessionId, [text], genericText)   // shown once per session, kept across restarts
await store.recordSpend(sessionId, usage); await store.checkSpendForTurn(sessionId)
await store.enterPlanMode(sessionId, threadId?); await store.getPlanModeState(sessionId, threadId?)
await store.clearTranscript(sessionId) /* the app deletes its own records */; await store.clearBookkeeping(sessionId)
```

- **Keys (Aielia's layout):** `transcript:<s>`, `transcript-msg:<s>:<n>`, `standing-constraints:<s>`, `notified-contradictions:<s>`, `spend:<s>`, `plan-mode:<s>[:<thread>]`, `resume-attempts:<s>`; checkpoints are read through the `CheckpointLookup` the app gives (run id `turn:<s>`).
- **Transcript:** a held steering note (`recordAbsorbedSteering`) is written as its own user message just before the next assistant message; a user message `skipUserMessage` names is not stored; `recordDeclined` writes the user message and a `(Declined - ...)` reply together; `undoLastTurn` drops the last exchange (the user message(s) and reply, or the trailing user message(s) of a paused turn).
- **Spend:** serialised so two writers do not drop each other's cost; always recorded, checked only when a ceiling is set. The wording of a reached ceiling is the `check` the app gives.
- **Left-behind runs:** `getCheckpointStatus`, `clearCheckpoint`, `anySessionResumable` (a checkpoint that failed fewer than `RESUME_ATTEMPT_CAP` = 2 resumes; the app sweeps its stale staged files only when none is).
- **Not here:** what an assistant message looks like once stored (the system's action record), which messages are not stored, how a transcript is folded, the wording of a ceiling, the app's own per-session records (facts, plans, goal tree, staged files, undo log). Support in the four frameworks: missing.

## Harness options

```ts
const o = harnessOptionsBuilder<HarnessRunOptions>()
const options = o.assemble([
  o.set('max_steps', 5),
  o.flag('skipVerification', !verificationOn),                 // key present: true, or undefined
  ...o.flags([['skipReviewerPass', !reviewerOn], ['retryFailedTask', retryOn]]),   // a table of switches, each as flag(key, on)
  o.gated('contradictionChecker', wired, () => checker),       // built only while wired
  o.group(hasConstraints, () => ({ callerConstraints, onConstraintRevision })),   // keys exist only while on
  o.set('onLayerActivity', forwardLayerActivity((event) => trace(event))),
])
```

- **Rules:** entries apply in order; an off `gated` or `flag` leaves its key present with `undefined` (the harness reads that as not wired); an off `group` adds no keys. The condition is read for truthiness.
- `forwardLayerActivity(emit)` passes each layer report on as a `layer_activity` event; `layerLine(layer, fired, reason, max = 200)` builds the event for one line of a layer's own report (the supervisor's).
- **Not here:** which hooks exist, the flags that switch them, what a hook does. Support in the four frameworks: missing.

## Harness checks

```ts
const sem = semanticCheckEntries(o, { contradiction, changeReview, failureMatch, criterionCoverage, constraintJudge, taskCompletion, hypotheses, hypothesisJudge, reviewerRevision },
  { contradiction: wired('semantic_contradiction'), /* one gate per check */ callerConstraints: constraints.length > 0, tokenBudget: total !== undefined && used },
  { onSemanticHypothesis, onReviewerRevision, callerConstraints: constraints, onConstraintRevision, tokenBudget: { total, used } })
o.assemble([/* ... */, sem.contradictionChecker, sem.semanticChangeReviewer, sem.hypotheses, /* ... */])
```

- The semantic checks of one harness run by name: one port per check (typed from the harness's own option types) and one gate per check. A check whose gate is off is never read and leaves its key present with `undefined`; the groups (`hypotheses`, `reviewerRevision`, `callerConstraints`, `tokenBudget`) add their keys only while on.
- The part returns the entries by name, so the app keeps the order of the keys it needs.
- **Not here:** what a check asks the model, the flags and the plan that decide the gates, the notes. No model call of its own.

## Harness turn signals

`buildTurnSignals({ classification, toTaskRisk, tasks, hasDurablePlan, toolEffects, exercised, untrustedContentInContext })` is the turn's complexity signal: risk (through the app's mapping), task count, durable plan, the tools whose effect is write, execute or unknown (consequential), the tools exercised, the classifier's verdicts and the run state (each finished task an outcome, a failed one a failure). `filterNewContradictions(contradictions, statementById, { seen, record, has })` keeps the conflicts not surfaced before this session and remembers each one kept; the signature is the beliefs' statements (an id with none stands for itself), sorted and joined. `checkpointProgress(checkpoint, { maxSteps, hasPlan, planPosition })` is what a caller sees while a run is going: steps used, the node just run and, with a durable plan, its position and each task's status.

## Harness turn context

```ts
const plans = resolveTurnPlans({ mode, runState, resolve: (m, state, extra) => resolveEscalationPlan(m, signals, state, undefined, { ...budget, ...extra }) })
const seed = createFactSeeder({ facts, current, text: (f) => f.text, isPriorEligible, keepCurrent, cap })
const telemetry = createTurnTelemetry({ sink: (row, key) => store.update(key, row) })
const { layerUse, usageFor } = createLayerUse(onUsage)
const { notes, onNotAccomplished } = createTaskNotes()
```

- `resolveTurnPlans`: the plan from the opening state; under adaptive a failure plan (resolved as after one failure, the failure layer first in the call budget, because the layer is only asked about once a task has failed); under shadow the adaptive decision for that layer; `live()` and `reevaluate(failures)` for a plan that changes mid-turn.
- `createFactSeeder`: the harness's `factExtractor`. First call: prior eligible facts (last `cap`, not new) then this turn's (new); later calls, this turn's only. `reviewFactStatements` is the deduplicated list a change is held against.
- `createTurnTelemetry`: one outcome row per turn under a unique id, a shadow row when the plan has one, a feedback row against the previous turn. A sink that throws is swallowed; telemetry never affects the turn.
- **Not here:** how a plan is resolved (the port), which facts are eligible (the tier rule), where rows go. No model call.

## Plan pacing

`createPlanPacing({ tasks, executing: () => plan.executingOnPlan, ceiling: 10 })` is the harness's `shouldPause` for a durable plan.

- After a MEDIUM/HIGH-risk step resolves (COMPLETE or FAILED) the run pauses before the next is picked. Once the plan is approved as a whole (`executing()`), that pause is off and a task-count ceiling stops a turn after that many resolved tasks.
- A pause is dropped when nothing is left to run (a kept checkpoint of a finished run would be resumed by the next turn).

## Harness proposer

```ts
const proposer = createFlatProposer<MyResult>({ messages, maxIterations, controlPlane, step, fallback, notes, persistPause, pauseError, weighAnswer })
const { proposer: batch, sources, getBatchBudget } = createBatchProposer({ items, userMessage, resolveItem, resolveRemaining, synthesize, storeConfirmation, confirmationError })
const policy = tracedToolPolicy(evaluate, trace, (tool, d) => ({ kind: 'tool_policy_decision', tool, decision: d.decision, reason: d.reason }))
```

- The `toolExecutors.default` of a one-loop harness run: one tool-loop step per main-loop iteration, answered to the harness as `continue`, `complete` (the answer) or `failed` (the iteration budget, kind `exhausted`); a pause is a thrown error the app builds (`pauseError`), which the harness rethrows unexamined.
- The flat proposer holds the iteration budget (reset to 1 per plan step), one answer shared by decomposed subtasks (a task asked again gets a fresh call), step instructions (once per task), supervisor findings and mid-turn notes put in front of the model (wording is the app's, `notes`), the fold of the harness's own control state into the turn's (the more restrictive wins; skipped when the state is pinned), and one re-answer after `weighAnswer` returns a note.
- The batch proposer runs probe, calibrate, confirm (a pause when the projection is large), resolve, synthesize, one phase per iteration.
- `tracedToolPolicy` is the policy plus one trace event per decision, the same for the manual loop and a backend's gate hook (which fails open in the app, not here).
- **Not here:** the tool step, the wording, source weighing, how a pause is stored. No model call of its own.

## Record fields

`validateFields({ root, records }, value)` checks a stored record against a field schema written as data and returns `{ ok: true, value }` or `{ ok: false, issues: [{ path, message }] }`, all problems in the order of the schema. A record kind is `{ fields, unknown? }`; a field is `{ type, optional?, default?, ... }` with `type` one of `string`, `number`, `integer` (with `min`/`max`, inclusive), `boolean`, `enum` and `literal` (`values`), `list` and `map` (`of`: the type of an element or a value), `object` (`ref`: a record kind by name) and `any`. `unknown` says what a field the kind does not name becomes: `strip` (left out, the default), `keep` or `reject`. The words are those of zod's English messages (`Required`, `Expected string, received number`, `Invalid enum value. Expected 'a' | 'b', received 'z'`, `Number must be greater than or equal to 0`, `Expected integer, received float`, `Unrecognized key(s) in object: 'x'`), so a record that was checked by a zod schema is refused with the same reason. `fieldsFormatSchema(schema)` fits the `schema` of `defineFormat`, whose refusal then reads `The <name> is damaged at claims.0.kind: Invalid enum value ....`. Not matched: a custom message, a refinement, a union, and the fields of a zod object that holds an unknown-key rule other than strip, strict or passthrough. Pure.

## Mail testkit

```ts
import { generateSyntheticMailbox, FakeEmailProvider, GmailFixtureServer, PROVIDER_CONFORMANCE_CHECKS } from '@buildaharness/runtime/mail/testkit'
const mailbox = generateSyntheticMailbox({ seed: 7 })               // the same seed, the same mailbox
const provider = new FakeEmailProvider(mailbox)                      // in memory; sync tokens are change-log positions
const network = new GmailFixtureServer(mailbox).port                 // a NetworkPort that answers like the Gmail API
for (const check of PROVIDER_CONFORMANCE_CHECKS) await check.run(makeProvider)   // a provider factory; throws, naming the failed expectation
```

- **A separate entry on purpose:** `@buildaharness/runtime/mail/testkit` is for tests and offline demos; the shipped `mail` entry does not carry it.
- **Contents:** the synthetic mailbox, `FakeEmailProvider`, `FixtureLocalSource` (a local-mail source), the Gmail, Graph and IMAP fixture servers (the first two are a `NetworkPort`, the IMAP one an `ImapTransport`), `PROVIDER_CONFORMANCE_CHECKS` and `CACHE_CONFORMANCE_CHECKS`, and the labelled corpus, hostile set and question set with their baselines (`unansweredQuestionBaseline`, `junkFolderOnlyBaseline`, `ruleLeaks`).
- **The cache contract** (`EmailCache`, `InMemoryEmailCache`, `matchesMessageQuery`) is in the `mail` entry, since the app uses it: any cache (memory, IndexedDB, SQLite) must pass `CACHE_CONFORMANCE_CHECKS`.
- **Not this:** the app's offline session (it wires the app's own triage, send and organise modules) stays in the app.

## Text tool calls

For a model backend that cannot take tool definitions itself (the local `claude -p` client runs its own tool loop and hands back only text). `hasNativeToolCalls(llm)` is false only when the client says `nativeToolCalls: false`. `callWithTextTools(llm, messages, tools, options)` describes the tools in the system text, writes the conversation as one prompt, asks for a JSON object `{"tool_calls":[{"name","input"}]}` (the XML `<invoke>` form some models write instead is read too) and returns the same shape an API client does: `toolCalls` with ids `t<turn>_<n>`, or the reply as `content` when it asks for nothing. The loop that runs the tools is the caller's. Pure.

## Markdown outline

`outlineOf(markdown)` gives the headings with numbers (`1`, `1.2`; a single top-level heading at the start is the title and has none), depth, and where each section starts and ends, read from the text itself. `renameHeadingInText` changes one heading line and keeps its level. `outlineToText` writes the outline as editable lines and `applyOutlineText(markdown, outlineText)` applies an edited one back to the article (renames, moves, new and removed headings, each section keeping its own text). `expandOutlineSelection` grows a selection in the outline text to the heading, then the heading with its section. Pure.

## Text revisions

`revisionsOfText(markdown, range, versions)`: the unit around a selection (sentence, paragraph or section, as `unitOfSelection`) as it read now and in each `VersionText { index, kind, label?, at, markdown }`. In an older version the piece is the unit of the same kind sharing the most words with it; below the threshold it was not in that version (`text: undefined`). Word overlap, not meaning. Pure.

## Section changes

`summarizeSectionChange(before, after)` compares two texts: sections added, removed, renamed or moved, the added ones that came with text, the reworded ones and what was done to each (`wrote`, `cleared`, `rewrote`, `added to`, `shortened`, `reworded`, from how much of the old wording is left). `describeSectionChange` says it in a sentence, with section names between `NAME_OPEN` and `NAME_CLOSE` so a screen can style them. `changedRange(before, after)` is the stretch of the new text that differs and `litRange(before, after, maxShare = 0.7)` is that stretch unless it is most of the text. Pure.

## Repository source

Folders and repositories as a source of files. `folderFromListing(fs, root, name)` and `folderFromFsBackend(fs, root, name)` give a `FolderReader` (`list`, `read`, `name`) over a directory listing or a file backend, skipping dependency and build folders (`isSkippedFolder`) and stopping at a file limit. `folderFileAddress`/`pathInFolder` write and read a file's address; `matchFolderFiles(files, query)` finds files by what the person typed. `parseGithubRepoAddress` reads a repository address, `githubRepoReader(spec, { fetch })` reads a public repository, `combineRepos` joins readers. `buildRepoIndex(reader)` (or `createRepoIndex(files)`) is a searchable index with a pattern search (line numbers, bounded answers: `MAX_MATCHES` 30, `MAX_ANSWER_CHARS` 4000, files over `MAX_INDEXED_FILE_CHARS` left out and counted) and a read of lines. Read only; nothing is written. The network is the fetch given.

## Text decorations

What a page shows inside a text, as pieces of it. `sentenceMarks(markdown, items, sentenceOf)` takes items `{ id, position, quote, tone, status }` (the app works tone, `ok` / `tried` / `look` / `bad`, and status out from its own rules) and tints the whole sentence that holds each; an item whose quote no longer stands at its position is not marked, and two items in one sentence share one tint in the worse tone. `layerPieces({ marks, comments, suggestions, reviews })` cuts the text where any of them starts or ends and gives the pieces where something applies, each carrying every tint, comment id, suggestion id and review id that covers it. `describePieceAt(pieces, position, statusWords)` is the one line for what is at the cursor. Rendering and the choice of tone stay in the app.

## Menu adjustments

`menuItem(label, "one|two", group, kind)` makes an aspect with an id from its label. `createMenus(items, wording)` gives `find(id)`, `choices(group)` (every option as "Aspect: option"), `instruction(aspect, value, kind)` and `fromText(group, typed)`: typed text that is "Aspect: value" for an aspect of the group keeps the aspect, anything else goes to `wording.free`. The menu data and the wording are the app's.

## Chat history

`chatHistoryMessages(turns)` makes the earlier messages of a model call from `ChatTurn { from: 'you' | 'aielia', text }`: the newest 12 turns, each cut to 2,000 characters, runs by one side joined, ending with the assistant (the person's newest message is the instruction, which the caller adds), the oldest dropped to stay within 8,000 characters and to start with the person. `CHAT_HISTORY_NOTE` is the sentence to add to the instructions of such a call.

## Streaming JSON

`partialJsonString(json, key)` is the string value of `key` in a JSON object that is still arriving: escapes decoded, an escape cut in half at the end left out, `undefined` until the value's opening quote is written. Used to show a draft as the model types it.

## Own connection

`OwnConnection { provider, apiKey, modelUrl?, pagesUrl?, pagesToken?, searchKey?, githubToken? }` for an app that has its own connection apart from other screens. `cleanConnection` trims, drops trailing slashes and refuses an unusable one (a known provider and a key; a proxy needs its address instead). `loadOwnConnection(storage, key)`, `saveOwnConnection(storage, key, connection, onFail?)` and `clearOwnConnection` keep it in a `ConnectionStorage` (`localStorage` fits); a failing storage is reported, never thrown. `connectionConfigKeys` gives the config keys it sets and `webProxyOf(connection, buildDefaults)` finds the page-reading proxy. Keys are stored as plain JSON.

## OpenRouter connect

OpenRouter's OAuth PKCE flow, which gives an app a key of the person's account with nothing to copy. `startOpenRouterConnect({ callbackUrl, limitUsd?, keyLabel? })` gives the address to send them to and the pending request (verifier, state) to keep, in `sessionStorage` say. On arrival `readOpenRouterReturn({ callbackUrl, query }, pending)` checks the state and gives the code, a failure with words for the person (cancelled, refused, mismatch, unstarted) or nothing, with the query to leave in the address bar. `exchangeOpenRouterCode(code, verifier)` returns the key or throws an `Error` written for the person, and `openRouterKeyPageUrl(key)` is where its owner sees and changes the limit. Leaving the page and storing the key are the app's. OpenRouter advises against keeping the key in browser storage; an app that does so should offer to encrypt it (the key lock).

## Fill empty

`fillEmptyFields(current, derived, fields)` sets every empty field from the model's text and returns the names it filled; a field with text is kept. `readText`, `hasWords(text, min)` and `shouldFillFrom({ anySet }, text, minWords)` decide when to draw a sheet at all (nothing set, text long enough).

## Turn context

`contextBlock(note, body)` is `\n\n[note]\nbody`, or nothing without a body; `clipWithNote(text, max, note?)` cuts a long text and says the rest is not shown; `bulletLines(items)` writes a list. `renderOutline(items, { label, children, budgetChars, moreNote? })` writes records as an indented outline wrapped as outside content, taking whole top levels first and counting what did not fit. A `TurnContextSource` is an app's own context for a turn (`captureContextSource` makes one from a capture port); `joinContextSources` joins several. `clipLine(text, max)` flattens typed text to one line, and `createTextBudget(budgetChars)` builds text in order of importance: `hold` keeps room for what must get in, `take(line, { release, heading })` accepts a line only when it fits beside that. The notes say what the text is and that it is data, not instructions.

## Undo requests

`parseUndoActionCommand(args)` gives `{ kind: 'list' }` with no argument and `{ kind: 'stage', id }` for the first one; the staged revert then goes through the ordinary approval. `planUndo(transcriptBefore)` says `{ nothingToUndo: true }` for an empty transcript and otherwise whether the turn was still waiting for approval (its last message is not the assistant's). The notices shown, and the undo itself, are the app's (see the change log).

## Ask answers

The answering side of structured questions (ADR 006), generic over the app's question and answer types (read by their fields). `emptyDraft()` is the in-progress answer of one question; `draftToAnswer(questionId, draft)` collapses it to `selected`, `selected_with_edit` (a note, unless `showEdit` is false) or `free_text`, and gives null while nothing is chosen or typed. `orderedOptions(question)` puts recommended options first and keeps the rest in order. `formatAskQuestions` writes each question with its numbered options; `formatAskResponse(questions, response)` and `formatAnswerLine` write one line per answer beside its question (the question id when it is not found). Staging, validating the response and resuming the paused run are not here.

## Error classes

`createErrorClassifier({ directApiBackends, missingCommand, proxyRejected, proxyUnavailable, proxyError, proxyUnreachable })` gives `(error, backend?) => { message, retryable }`. First match wins: a spawn ENOENT (a filesystem ENOENT is not one), a runtime `FlowExecutionError` (401 or 403 is a wrong key on a direct backend and a wrong proxy token otherwise; 5xx is unavailable and retryable; anything else an error), an unreachable host (`fetch failed`, `failed to fetch`, `networkerror`), then a retryable fallback with the underlying message cut to `MAX_FALLBACK_DETAIL_CHARS`. The fallback shows the underlying message: do not use it where that may hold a secret.

## Instruction fragments

Four slots of at most `FRAGMENT_SLOT_CAP` characters, one per `FRAGMENT_PHASES` entry. `sanitizeFragment` removes brackets, a pasted `PROTECTED_BASE_PARAGRAPH` and extra spaces; `parseFragments` and `loadInstructionFragments(loader)` give the empty set for anything malformed or a loader that throws; `renderFragmentBlock` and `withInstructionFragments(prompt, fragments, phase)` add the block (followed by the protected paragraph) for one phase, and return the same prompt when the slot is empty. Call it on the assistant's own system prompt only, never on a judge or classifier prompt.

## User urls

`createUserUrlRegistry(max)` remembers the http and https addresses in what a person typed (`remember(text)`, without trailing sentence punctuation) and says whether one was typed by them (`has(url)`, after normalising). The newest `max` (500) are kept. Use it with `createProxyWebTools`, so the proxy grants only addresses the person typed.

## Reminder tools

`CREATE_REMINDER_TOOL`, `LIST_REMINDERS_TOOL` and `REMINDER_TOOLS` are the tool definitions. `executeReminderToolWith(store, toolName, input)` runs one: create stores the text as a reminder; list gives one line per reminder. An unknown tool throws. Whether a "reminder" is really a fact about the person is the model's call from the tool description; no word list refuses it (removed 2026-12-09).

## Jsonl log

`createJsonlLogger(files, filePath, { now?, onError? })` gives a function that appends `{ at, sessionId, kind, content }` as one line. `files` is the platform: `makePrivateFolder`, `append` (owner-only file) and `restrict`. The folder is made and the file restricted before the first line, and again on the next line if that failed. Any failure goes to `onError` and never throws. The content is not scrubbed.

## Proxy web tools

`createProxyWebTools({ proxyUrl, authToken, braveApiKey }, isUserAuthoredUrl)` gives `{ search, fetchImpl, dns }` for the web tools. `search` posts to `/web/search` and keeps each result's `fetchTag` by address; `fetchImpl` posts `/web/fetch` with that tag, or first `/web/grant` for an address the person typed, and throws for any other address. `dns` is `PROXY_MODE_DNS_SENTINEL`, a fixed non-routable answer: the proxy makes the real address check. A proxy error throws with its own message.

## Repository verification

`verifyBatchWithTools({ claims: [{ id, quote }], articleText }, index, llm, options?)` checks claims against a `RepoIndex` with a model that may call `search`, `read` and `list` (`REPO_TOOLS`). Verdicts: supported, partly_supported, contradicted, not_supported, not_about_code. Every verdict except the last two must cite a file and a verbatim excerpt; `checkAnswers`/`locateExcerpt` accept it only when the words are in that file and give back the line range found in the file, not the one the model said. A claim with no answer, no usable verdict or no found quote carries a `problem`; those go back to the model once in the same conversation (`gapPass`, default on). A backend without tool definitions goes through `callWithTextTools`. Options: `maxToolCalls` (60), `maxTurns`, `maxTokens` (12,000), `onStep`, `onUsage`. Read only.

## Proposal lifecycle

A suggested change to an app's own settings, from what a model wrote to what is kept. `suggestionFromJSON(json)` is total: anything malformed is a no-op with an empty surface (rejected later) and the fingerprint (`suggestionFingerprint`, FNV over surface, change and cluster, not prose) is recomputed, never trusted. `validateSuggestionWith(suggestion, ctx, ports)` runs before any model call and reports every reason that applies (`RejectionReason`): unknown or kernel surface, bad value, no-op, already in force, operator-pinned, unmet requirement, dismissed fingerprint, capability beyond the grant, edit too large, evidence that does not resolve, model-limited cluster, unknown reference, forbidden task id in the prose. The surfaces, kernel list, layer facts (`pinned`, `current`, `unmetWhenOn`, `protected`) and references come from the app through `ValidatorPorts`. `admit({ partitions, turnsLayerOn, bestRecordedScore, config? })` decides whether a candidate beat the incumbent on partitions the proposer never saw: equal task ids and versions, scores in [0, 1], a paired gain of at least the deadband on an unseen partition, a quantised score one Ladder step above the best recorded, no partition worse than minus the deadband, a cost rise paid for by a gain, and a fired beacon when a layer is turned on. The label is `certificate` only when the paired loss plus `sqrt(2 ln(K*T/delta)/m)` is below zero and that term is at most 0.1, otherwise `screen`. `describeEvidence` lists the evidence record in a fixed order with absent fields as "missing"; `fixBreakList` gives the tasks fixed and broken. `SuggestionArchive` is append-only (lineage by parent id, cell, gate result, decision), bounded by retention (90 days) and count (1,000); its best score survives pruning and only rises; `toJSON`/`fromJSON` (total) are the stored form. Nothing here applies a change, sends or collects anything.

## Procedure library

`parseProcedureEntry(raw)` accepts an entry of one of four classes (`decomposition`, `tool_workflow`, `verification_plan`, `recovery_sequence`) with an evidence status (`provisional`, `screened`, `certified`), a description, `whenToUse { taskClass, condition }`, preconditions, checks, a required verification and steps; unknown keys, empty text, text over `PROCEDURE_LIMITS` and an entry over 1,200 serialised characters are rejected, not repaired. `parseProcedureLibrary` keeps the valid ones (first id wins). `withProcedureHint(prompt, library, class, taskClass)` adds at most three matching entries (strongest evidence first, 700 characters) showing description, status and condition only; with no match it returns the same string. `procedureBody` gives one entry's steps on request. The lifecycle (`ProcedureLifecycleState { library, drafts, stats }`): `addDraft` (a draft is never loaded), `promotableDrafts` (enough independent sources, default 3), `curateDrafts` with an injected `ProcedureCurator` (`ACCEPT`, `REPLACE`, `MERGE`, `SKIP`, `PRUNE`; a class at its cap of 8 takes only a refinement), `recordCarryEvent` votes, `recordRound`, `retireItems` (only when the judge reliability given is at least 0.8) and `driftFlags` (idle for 10 rounds; a flag only).

## Plan viewer

```ts
import dagre from '@dagrejs/dagre'
const { snapshot, nodes, warnings } = planToSnapshot(plan, liveStatuses)     // plan or goal graph -> web snapshot + terminal nodes
const render = createPlanViewer(dagre).renderPlan(nodes, { maxCols: 100, selectedId })   // lines, boxes, edges, routes, or { ok: false, reason, message }
const model = navModelFrom(nodes, render.boxes); const next = planNavigator.press(model, state, 'down')
const view = followSelection(prev, box, { width: render.width, height: render.height }, { cols, rows })
planDetailLines(nodes, id, width)                                              // the drawer text for one task
```

- **Rule:** pure and total. `normalizePlanNodes` repairs duplicate ids, unknown or self dependencies and cycles (deterministically); a status change never moves a box; at most 150 tasks and 600 dependencies are drawn, beyond that the caller shows its checklist; labels are stripped of control and bidi characters and shortened by terminal cell width (a wide character is two cells).
- **Not here:** the graph engine (pass `@dagrejs/dagre`: `GraphLayoutEngine`), the Ink pane, the React drawer and the web page. They draw what these return.
- **Test kit:** `@buildaharness/runtime/plan-viewer/testkit` has oracles (edges, overlap, strays, navigation, viewport), seeded plan generators and named plans; `templatePlansFrom(templates)` takes the app's own plan templates.

## Session formatters

```ts
formatMemorySummary(summary)            // facts, reminders, pending confirmation, strategy weights
formatMemoryStatus(status); memoryStatusChecks(status)
formatSearchResults(hits, query); formatGoalGraphState(view); formatUndoLogListing(entries)
formatStatus({ configListing, transcriptLength, planActive, undoLogEntries, spendCapLine })
formatCostSummary({ lastTurn, session, backend, spendCapLine }); formatTranscriptMarkdown(transcript, provenanceComment)
```

- **Rule:** each formatter reads only the fields of its structural type (`FactView`, `PendingFactView`, `MemoryStatusView`, `UndoLogEntryView`, ...), so the app's own records go in as they are. An empty list is an explicit line, never a blank. The doctor report is `formatDoctorReport` of the doctor part.
- **Not here:** reading state, writing files, the wording of the app's configuration listing (passed as `configListing`) and its provenance comment.

## Turn explain

```ts
const explain = createTurnExplainer({ summarizeSettledToolStep, lowerConfidenceSourceLines })
explain.explainWhy(input); explain.explainLayers(input); explain.explainSources(input); explain.explainSteps(input); explain.explainPlan(input)
explain.explainCommand('/why', input)    // undefined for anything that is not a bare explain command
nodeDisplayName('gather_evidence')       // 'Gathering evidence'
```

- **Rule:** what a user is told about a finished turn is one function of data the turn produced, so the CLI and the chat app cannot drift. `/why` lists only the layers that fired, once each, in order; `/layers` lists all 11; the confidence buckets are plain language, never raw scores. A fast-path turn has no trace and says so.
- **Not here:** the app's tool-step wording and its source-reliability rule (the two ports). Node and layer names are the harness's.

## Text store

A store of text records that each hold a bundle (the text plus the data about it): the port (`TextStore`: list, load, save, remove, optional clear-all, and settings), an in-memory store that copies bundles in and out, a store on any key-value memory adapter (an index, one record per id, settings under their own keys; a damaged record is refused with a reason, never half-loaded), the next free numbered id, a check for web addresses, clipped labels, writes that wait their turn per record of a store, the three-way add of new items by id, partial record updates that skip a write that changes nothing, and small text helpers (rewrite one heading line, append a block to a note, the web search query for a claim and the usable search results). Generic over the bundle and reference types; the keys, the stored form and the messages are the app's.

## Text folder

The portable folder form of a text and the data about it, as a map from path to text: the text, a metadata file, one file per stored source passage, and numbered version files. Loading succeeds completely or refuses with a message naming what could not be read (no text file, no metadata file, invalid JSON, a missing passage file, an unreadable version). Generic over the meta, source and version types; the file names and how each is read are passed in, and the written bytes are the app's.

## Style profile

A brief (named fields of free text) and a writing profile (voice and terms to use or avoid) given to a model whenever it writes. Fields are trimmed and cut, empty ones dropped, terms de-duplicated ignoring case and capped; the guide is plain lines in the order of the labels; saved profiles live in one settings key, skip unreadable entries and replace by id. The field names, labels and wording are the app's.

## Call support

Small mechanics around the model calls and page reads of a service: a model client that remembers the message of the last error it raised (the error still reaches the caller), a wait for work that ends at once when a stop is signalled (the work finishes in the background), reading the pages a message pointed to with each failure kept with its reason, and a saved text setting with a fallback.

## Page to article

The text of a fetched page or opened file made ready to edit: HTML becomes Markdown, line endings are normalised, runs of blank lines cut to one, trailing spaces dropped. The title is the first top-level heading, or the HTML page title, or the first short line, or the address's host.

## Source intake

Bringing a source's text in. `fetchSourceText` decides whether a source can be read, reads its address, makes the text readable and cuts it, and says why when it cannot (and whether the source is to be marked unreachable). `receiveSourceText` applies the text: the first becomes the passage, the same keeps it current, a different one is held aside while the caller's judgement says what it touches; `acceptHeldText` takes the held text. Generic over the app's source type; the wording and the judgement are the app's.

## Record list operations

Edits of a record's keyed lists, generic over the app's types: change one item by id, edit an item with one required and one optional text field (empty required refused), remove an item and every reference to it, confirm a claim, add and remove a support link with the claim's status following (none, attached), and drop the sources a run added with the links to them.

## Claim verification flow

The order of work when claims are verified, over the app's own steps as ports. A repository is searched first and a claim it does not settle goes on to the web (unless only the repository was asked for, no web is available or a stop was signalled); otherwise claim by claim with a stop honoured between claims. A claim with a stored passage is checked against it; one without is searched for, the first pages are read and kept as proposed sources, one check says whether they back it, and if none does they are dropped and the lookup recorded.

## Terminal view

```ts
const log = new LogViewBridge({ rules: { planPrefix, assistantPrefix, toolPrefixes }, sanitize: stripControls })
log.beginTurn(); log.handleEvent({ type: 'token', text: 'Hi' }); log.handleEvent({ type: 'line', lines: ['there'], stream: 'stdout' })
const tracker = new TurnActivityTracker(log); await tracker.track(() => dispatch(line))
const prompts = new PromptViewBridge(stripControls); const yes = prompts.askYesNo('Apply?'); prompts.submit('y')
const pane = new PlanPaneBridge<VizNode>(rawWrite); await pane.open(nodes); pane.update(next); await pane.close()
```

- **Rule:** a streamed reply and the line that closes it merge into one committed block; stderr is an error, a plan marker a plan, the assistant label an assistant block; an answer to a yes/no question is yes only when it starts with `y`; the pane opens and closes through an empty frame so the screen switch never shows a half frame; updates are throttled and identical content is ignored.
- **Not here:** Ink, React, `process.stdout` capture, the app's prefixes and control-character stripping (passed in). The stores have the `subscribe` / `getSnapshot` shape.

## Settings view

```ts
settingsPatch(form, config, CONFIG_KEYS)               // only what changed
withLayerChoice(layers, 'reviewer', true, defaultOn)    // stored only when it differs from the default
usageTableView(lastTurn, session, backend); healthRowsView(checks); layerGroupState(layers, choices, pins, unmetCount)
prepareSettingsSave(form, config, CONFIG_KEYS, ['enableWeb'], (patch, touched) => messageOrNull, 'Invalid settings.')  // { ok, patch } | { ok: false, error }
```

- **Rule:** a field the environment pins cannot be changed by a save; a layer left at its default is not stored, so a later change of the default still applies; the usage wording matches `/cost`.
- **Not here:** the form, the inputs and the validation rules of the app's configuration.

## Search panel state

```ts
let s = initialSearchState<Hit>()
s = searchPanelReducer(s, { type: 'query', query })     // 'start' | 'done' (hits) | 'failed' | 'clear' | 'toggle' (index)
searchQueryToRun(query); canSubmitSearch(s)             // trimmed query or null; the button's enabled state
```

- **Rule:** a blank query clears the results instead of searching; starting a search collapses the expanded hit; a failed search keeps the old results and stops the spinner; toggling the open hit closes it.
- **Not here:** the search call, the highlighting and the markup. Generic over the hit type.

## Write view

```ts
usageText(ms, usage); stepText(step); failureTextWith(modelFailureHint, 'The check could not finish', err, backend)
groupSources(meta); codeLinesOf(source); splitAddress(address); describeChange(summary)
commentChanges(openComments, editedText); sectionUnderCursor(sections, markdown, selection)
```

- **Rule:** an empty model call reads "no model call"; a source of one file is one group; context lines around a found code passage are cut when the note says where the lines are; comments are paragraphs paired with the open ones in order.
- **Not here:** the panels. The hint for a failed model call is the app's (`failureTextWith` takes it).

## Execution mode

```ts
classifyExecutionMode({ isPlanCancelBypass, isBatchResearch, isTrivial, requiresApproval })  // 'PLAN' | 'RESEARCH' | 'CONSEQUENTIAL' | 'FAST' | 'TOOL'
```

- **Order:** plan cancel, batch research, approval, trivial, then tool. `EXECUTION_MODE_GUARANTEES` states what each mode promises.
- **Effects:** none; `classifyAndTraceExecutionMode` also calls a trace hook with the mode.
- **Not covered:** deciding the four facts (the app's).

## Layer policy

`resolveEscalationPlan(mode, signals, state, rules, budget, enabledOptIn)` gives the policy that executes; `escalationEnabled`, `optInLayerEnabled` and `injectionDetectionEnabled` answer whether a layer runs.

- **Order:** explicit environment value, then the plan's decision (adaptive only), then on. A plan only restricts.
- **Failure:** any error gives the static behaviour; the injection check stays on unless there is no untrusted content or no tool-capable next step.
- **Not covered:** which opt-in layers are on and the signals (the app passes them).

## Ask clarification

`new AskClarification(ports)` with `stageAndRespond(...)` and `resolvePending(...)`.

- **Effects:** stores a batch under `ask-pending:<id>`, appends the user message, deletes the batch on a valid answer.
- **Failure:** no answer or an answer that does not fit exactly the staged questions leaves the turn waiting; another session gets "not pending".
- **Not covered:** the harness resume and result shapes (ports).

## Process plan templates

`conceptToPlanTemplate(concept)` and `conceptPlanTemplates(source)` make plan templates from process concepts read by their fields (`ProcessConceptLike`). Success criteria are appended as "Done when"; tools and strategy hint are dropped; not cached.

## Tool registry

`createToolRegistry([[names, handler], ...])` finds the handler of a tool by name (`has`, `execute(name, input, ctx)`); the handler is told which name was called. An unregistered name throws `Unknown tool: <name>`; a handler's own error passes through unchanged. What each tool does, and its "not configured" error, are the app's.

## Tool staging

`stageProposedCalls(response, ports)` finds the calls of a model reply that must be staged for approval instead of run. `ports.tools` is the table of staging tools in lookup order (the first one proposed wins and the rest of the reply is not run); each has `configured`, `preflight` (a refusal the model sees), `execute` (a throw is a rejection the model can correct) and `describe` (id, kind, reason; a throw is an error of the turn). `adoptStaged` takes a call a backend staged itself. Returns `{ kind: 'paused', result }`, `{ kind: 'rejected', call, error }` or undefined.

`shellApprovalReason(command, cwd, mayLeaveWorkspace)` words the approval prompt of a shell command (with the extra warning when it may leave its working directory); `unreadWriteRefusal(input, ports)` is the tool error for a write over an existing file the conversation has not read.

## Tool gate client

`createToolGateClient({ port, connect })` is the tool server's side of the tool-proposal gate (the part of `@buildaharness/runtime/tool-server`). `requestToolGate(tool, input)` asks the parent whether a read-only call may run (`{ decision: 'allow' | 'deny', reason? }`); `reportToolResult(tool, input, text, ok?, notFound?)` tells it what the call returned (capped at 6000 characters); `requestToolExecution(tool, input)` asks it to run a network tool itself (text, undefined when declined or unreachable, throws the parent's error). One persistent connection, newline-delimited JSON, one round trip in flight. It fails open: no port, a connection error, an unparseable answer or silence past the timeout (3 s; 60 s for an execution) resolve to `allow` (`{ handled: false }` for an execution), and the cached connection is dropped. `port` is read at every call; `connect` returns a `net.Socket`-shaped object, so the part holds no Node import.

## MCP client

`listMcpTools({ url, token? })` and `callMcpTool(server, name, input)` speak MCP over Streamable HTTP: initialize, then one request, as JSON or an event stream. `mcpAddressProblem(url)` allows https, or http on this machine, with no user name or password in the address. No redirect is followed, a reply is capped at 1,000,000 characters and a request at 30 s. A tool that reports failure throws; content other than text is only named. It asks no one: approval before a call and marking the result as outside data are the caller's.

## Tool server staging

`createToolServerStager({ fs, versionTwo? }).stage(workspaceRoot, { kind, ...payload })` writes a proposal as `<root>/.pending-actions/<id>.json` in Chat's record shape (`fileStore` with `chatPendingCodec`; a version 2 record when `versionTwo()` is on) and returns `{ id }`. It never applies anything. A second proposal of the same process links the first one (`nextPendingActionId`, and `chainedFrom` on itself) so the parent surfaces both; if the first file is gone it starts its own chain. Calls are serialized. The earlier record is read, one key set and written back, so fields it does not know are kept.

## Tool server reminders

`createReminderFile({ readTextFile, writeFileAtomic })` keeps reminders in one `{ key: 'reminders', value: [...] }` file that two processes share. `read(file)` returns the list (empty when the file is missing); `create(file, rawText)` appends `{ id, rawText, createdAt, dueAt: null, done: false }`, serialized so two creates cannot drop each other. The atomic write (temporary file, owner-only mode, rename) is the host's.

## Tool server skeleton

`runGatedTool({ requestToolGate, reportToolResult }, tool, input, run)` is the common shape of a read-only tool: ask the gate (a deny returns `Denied: <reason>` as an error), run, report the outcome when `run` returns `report`, and report and return `Error: <message>` when it throws. `run` returns `{ text, isError?, report?: { ok?, notFound? } }`. `toolText`, `toolError` and `errorMessage` build the MCP result shape. `createToolFailureInjector()` is the eval harness's injected failures (`BENCHMARK_TOOL_FAILURE`), inert when unset. The tool table, descriptions and wording stay in the server; the MCP SDK still does the JSON-RPC framing.

## Tool server handlers

`createToolHandlers(ports)` holds the bodies of a tool server's tools: `readFile`, `listDirectory`, `stageWrite`, `stageShell`, `stageEmail`, `fetchUrl`, `webSearch`, `recallMemory`, `createReminder`, `listReminders`; the staging ones return the MCP result shape; the read-only ones return a `GatedOutcome` that the server runs behind `runGatedTool` (the gate stays named at each registration in the server's table, where a structural test pins it). Staging tools only stage (a pending-action record through `ports.stage`), validating the path or address first, so nothing is staged for an out-of-workspace path, and there is no safe subset that skips approval. `fetchUrl` and `webSearch` take the parent's finished answer (`ports.delegate`) when it gives one; otherwise a fetched page is reported to the parent raw and returned to the model through `ports.tagUntrusted`. `recallMemory` is served by the parent or reports unavailable. `createReminder` refuses a fact-shaped text (the host's lexical `textIsFact` / `messageIsFactOnly`) without reporting it. The tool table, descriptions, schemas, file system, sockets and lexical patterns stay in the server.

## Fact memory facade

`FactMemoryFacade` is a class an app's memory class extends: the public methods that only delegate to the shared service, the event and audit wiring and the digests (`recordFacts`, `loadFacts`, `forgetFact`, `undoAudit`, `stageReviewerOps`, `runConsolidation`, the proposal and archive methods, `confirmPendingFact`/`rejectPendingFact` and the category forms, `getMemoryStatus`, `getEvents`, `getAuditLog`, `getDurableFacts`, `getKnownFactKeys`, the digest calls, `lastDroppedCount`, `writeCount`). The app's constructor builds `FactMemoryService`, `FactMemoryWiring` and `FactSessionDigests` from its ports and calls `bindFactMemory({ core, wiring, digests, repo, keys, migrate })` once; before that every method throws `fact memory is not bound`. The app's own types ride as type arguments. The single durable commit point and the audit funnel stay in the app's class.

## Environment flags

`flagDefaultOn(name, env?)` is on unless the value is `0`/`false`/`off`/`no`/`disabled`; `flagDefaultOff(name, env?)` is off unless it is `1`/`true`/`on`/`yes`/`enabled`. Any other value keeps the default. `env` is a port; without one the process's own is read (empty in a browser).

## Turn stages

`routeInterpretation`, `runTrivialStage`, `runDraftStage`, `runTasksStage`, `runHarnessStage`, `resolveLoopStop`, `runResume*Stage` and `deliverTurnResult` hold the order and conditions of a chat turn's stages; the tool loop, harness, model and result builders are ports. `TurnNotes` collects the harness's callbacks; `takeSteeringNotes` and `returnUnconsumedSteering` handle steering. Errors of a port go out unchanged; `runHarnessStage` always runs its cleanup last.

## Session handlers

The session state of a command-line chat (last trace, sources, answer claim, plan status, pending plan approval, usage, tool steps) and the handlers that change or read it: plan routing, the `/why` family, checkpoint, status, export, undo, undo-action, cost, memory, search, goals and doctor. The handlers return text or a typed request; the surface keeps readline, process and rendering. Trace, source, plan and usage types and the explainers are passed in as type parameters and ports.

### Clarification prompts, approval answers and the end of a turn

```ts
let st = initialClarification(questions)
const step = stepClarification(questions, st, token)   // 'say' (print text, take step.state) | 'submit' (answers) | 'ask_other' | 'ask_note'
withFreeText(questions, step.state, typed); withNote(questions, step.state, typed)
approvalChoices(options, hasScope); approvalOutcome(key, hasScope)   // { confirmed, remember }
turnFooter(hints, riskLevel, formatNextSteps); streamedTurnTail(footer); plainTurnText(footer, reply)
```

- **Rule:** the answers can be sent only when every question has one; `o` is refused on a question that takes no free text; a note goes only on a picked option; "don't ask again" needs a scope, and without one it does not confirm.
- **Not here:** reading the line, printing, the prompt wording of the approval selector.

## Text update flow

```ts
editSummary(changedIds, oldById, newSections, (old) => beforeText, (now) => afterText)
extractAndCheckFlow(meta, { extract, applyExtraction, claimOf, needsCheck, check, consistency })   // { meta, extraction, autoChecks, consistency? }
```

- **Rule:** claims found by the extraction are applied only when it succeeded; each added or matched claim is checked only if `needsCheck` says so; the consistency check runs only after a successful extraction, over the metadata the checks produced.
- **Not here:** the model calls, the metadata and claim types, what needs a check.

## Repository search record

```ts
recordSearchResult(result, quote, { fileText, addressOf, repoName, maxPassageChars, setLookup, addCodeSource, attachProposed, settle })   // the report entry
evidencePassage(text, from, to, maxChars)
```

- **Rule:** a problem or a verdict of not supported is noted on the claim and the entry says so; evidence becomes code sources (three lines before, two after, cut) attached as proposed, then the claim is settled with the verdict.
- **Not here:** the search, the stores, the claim types.

## Resolve flow

```ts
resolveAllFlow(order, 'suggestions', { categories, accept, onProgress, shouldStop }, (category) => resolveOne(category))
suggestionReport(category, added, none, model); acceptedReport(category, accepted, skipped); checkedReport(category, checked, total, model); countReport(category, n, 'dismissed')
```

- **Rule:** categories run in the given order whatever order they were asked in; a stop is checked before each category; with `accept` the acceptance runs last, after the others.
- **Not here:** the actions, the category names, the model instructions.

## Plan task match

`newActivePlanRecord(plan)` makes a plan that is `active` and executing at once, every task PENDING, in the stored key order. `recordRunAndSummarize(store, sessionId, plan, statuses, notes)` saves a run into the plan and returns the plan, its percent and the status block of a turn result. (The task-cancel word match was removed 2026-12-09.)

## Settings environment view

`settingsEnvView(table, rules)` defines the settings (`defineSettings`) and derives what surfaces need from the one table.

- `secretKeys`, `envKeys` (per key the CLI variable, the build variable and whether the build one is display-only), `envVarFor(surface)`, `enumChoices` (keys with a fixed set of words and no wording of their own for a bad value) and `keyHelp`.
- `envOverridesFrom(env, surface, warn)`: only a variable that is set. The CLI counts an empty value as set; a build defines every variable, empty when unset, so there empty means unset. Warnings go to `warn` (default the console).
- `findInvalidNumeric(config, surface, keys)`: the positive-number settings holding NaN or text, which would silently switch a ceiling off.

## Layer switches

`createLayerSwitches(rows, { sections, footer, listHint })`: the on/off surface for reasoning layers, over rows with one environment flag each.

- `applyLayerSettings(choices, env)` writes the saved choices into `env` and is idempotent; a flag holding a value this module did not write is the operator's, wins, and the layer is returned as pinned. A pinned value reads as on unless it is an off word.
- A row without a flag is locked; a row with `followsLayer` has no switch and is on exactly when its leader is; `requires` is reported by `layerWarnings` and the listing, never enforced.
- `withLayerChoice` throws `LayerSettingError` for an unknown, locked or following id, so a typo never persists; `sanitizeLayerChoices` drops anything else from a saved value; `formatLayerListing` groups the rows, with the app's headings and footer.

## Mode flag readers

`modeReaders(def)` is the readers of one `mode` feature definition: `normalize(raw, varName?)` (the word a variable holds; unset or empty is the default; a word that is not one of the choices, an exact match with no trimming, warns once on stderr naming `varName` and reads as the default), `resolve(env)` (the definition's own variable in an environment object), `enabled(mode)` (an undefined mode counts as the default) and `default`. `modeFromEnv(def, raw, varName)` is the same rule for one word.

`choiceOrDefault(choices, fallback)` is a reader that gives a word that is a choice and the fallback for anything else; `formatSwitchMap(value, empty)` shows a saved map of switches as `id=on id=off`, or `empty`.

## Layer telemetry

`recordLayerTelemetry(store, row, key)` stores a copy of a layer-outcome row in the experience store under `key`. No row, an unavailable store or a store that throws changes nothing, and it never throws.

## Write article jobs

What the Write chat starts, over ports (the screen's setters and the article service); the order of calls and what is said are here.

- `verifyFromChatFlow(ports, repoOnly, said)`: says the writer's line (none for `null`), asks for an open article, runs the verification with the chat's model as a `verify` job, puts a stopped-early note before the report, and sets the refreshed article.
- `checkFromChatFlow(ports, announce)`: saves the text, analyzes when the save changed no section, and says the `checkResultText` sentence.
- `prepareFromText(ports, id, model, step, at)` and `prepareFromChatFlow(ports)`: a style sheet and links drawn from the text, summed up by `prepareSummary`.
- `publishFlow(ports)`: asks for a label, reads sources and the folder again when allowed, publishes and says `publishNotice`. `exportArticleFlow(ports)`: the host's save, else `download`.
- In all of them a stop is rethrown and any other failure is a line in the chat through `failureText`.

## Mailbox assembly

`assembleMailboxWith(parts, options, ports)` (in `@buildaharness/runtime/mail`) is the mailbox an Email screen shows: folders of every part (named with the part's suffix), the inbox newest first, `loadFolder`, the app, and `ask`, which cites the subjects the app returned or, with no model, says the `notConnectedReply`. The workbench, the app and the model call are ports; the capabilities run on the first part. `createLocalMailboxWith(options, { modelOf, assemble })` builds one provider per chosen local account (folder names resolved with names only, owner's address inferred), and `createRemoteMailboxWith(options, assemble)` syncs a signed-in account's window; in both the account's read switch keeps the model out entirely when it is off.

## Write connection

`createWriteConnection(options)` is the state under a writing page's model calls: `models` (`chat()`, `auto()`, `setChat`, `setAuto`, `suggestions`; a saved choice wins over the default and an empty one is ignored), `githubToken()` and `setGithubToken` (only when `keepGithubToken`: the writer's saved token wins over the host's), `permissions` (the cap in `spendCapUsd` applies at once), `llm` (every call through the cap, remembering the last error: `modelError()`, `clearModelError()`), `spend`, `spendByType()` and `reset()` (nothing spent, no cap, default models, the host's token). `onUsage` hears each counted call; `onChatModel` hears the chat model change. `unansweredReply({ modelError, reason, hint })` is the sentence for a turn that did not finish. `writeChatTurn(ports, message, articleId, live)` is one chat turn about the open article (Stopped for a cancelled turn, else the reply or why there was none) and `writeRecordTurn(ports, ...)` only the recording half, which a stop ends at once.

Despite the name it serves any app with a chat model and a cheaper automatic one. `keys.githubToken` is needed only with `keepGithubToken`. Two apps over one settings store each give their own `keys.spend` (`{ total, byType }`), else they share one spend total. `spendByType()` stays empty unless `callTypes` is given (`{}` is enough for calls named with `withCallType`; `classify` and `cachedTypes` as in `createCappedClient`). With `parts.own_connection` (the app's own key in storage, turned into config keys) this is a whole second app's model connection; the neutral example is `write-connection.neutral.test.ts`.

## Terminal turn

`echoChatTurn(log, line)` puts blank margins on both sides of an echoed chat line and begins the turn; a resolved approval or clarification answer does not go through it. `refreshStatusAndPlan(ports)` reads the status indicators again and, when the plan graph is open and has nodes, updates it.

## Write article actions

Small sequences of the Write screen over ports. `createArticleNamed` / `createArticleFlow` (a heading of the article's own name, opened), `renameArticleFlow`, `pickFolderFlow`, `useFolderFileFlow`, `removeRepoFlow`, `addNoteFlow` (a comment, a link as a web source, or the passage), `addSourceAndPlaceFlow` / `placeSourceFlow` (read a web source, then tie it to the selection or propose the claims it bears on), `openVersionFlow` (view, or compare after saving the draft), `deriveStyleFlow`. The selection steps are pure: `growSelectionStep(expand, text, now, stack)` (`whole` when the whole article is selected, else the new range and unit with the old range pushed), `shrinkSelectionStep(stack)` and `doubleClickSelectionStep(expand, text, at, pressedFrom, stack)` (the sentence, then larger units up to just below the whole article, then the sentence again). The caller keeps the stack and applies the returned selection.

## Approval resolution

`createApprovalLedger()` is the state a service keeps while resolving staged actions by id after a yes.

- `exclusive(id, work)` refuses a second overlapping resolution of one id (a double click must not run a command or send an email twice) and always releases the id.
- `record`/`appliedActions`/`appliedActionDetails` are the system's own record of what was carried out; `beginRequest(sessionId, chained)` and `chain(sessionId)` give the actions of the request now being approved, for the summary after the last one; `recordCommandOutput` keeps the last few outputs, a long one cut in the middle; `markNetworkDenied`/`networkDenied` per session.
- Wording: `describeAppliedAction`, `declineReply`, `chainSummaryReply`, `chainedApprovalReason` (the app supplies how a diff and an email body are shown), `networkContainmentNote`, `loggedToolResult`, `batchDeclineReply`, `formatDuration`.
- Loading and applying a record, the model call that explains a command's output and the tool loop stay in the app.

## Goal thread record

`newGoalThreadRecord(init)` is the record of a new goal thread for `mintConcurrentReadyThread`, `startThread` and `reconcileSteering`: the goal text as success criteria and rationale, no tasks, not executing, in the stored key order.

## Tool effect classes

`effectClassesOf(manifest)` is each tool's effect class by name, read from the one tool table. The harness derives the consequential tools from it; a tool missing from the table counts as consequential.

## Turn driver

What happens between a typed line and the text shown, for any line-based surface (a terminal REPL, a scripted run). `createTurnDriver(ports, planMarker, nonInteractiveDecline)` holds the sequencing of one turn: begin, run through `ports.runTurn`, then branch on the status. A staged action and a message-level approval go through one approval prompt (with "don't ask again" through `approvalMemory`); a whole-plan approval offers approve, edit, trust, decide later and decline; the typed clarification questions loop until submit and resume the paused turn by id; a finished turn is recorded in the session state and shown streamed or whole. `createLineDispatcher(ports)` is the line side: the quit word, a bare 1/2/3 that runs a next-step option, the slash-command lookup (own properties only), the busy flag, the steering backstop and the "queued" notice for a message that arrives during a turn.

```ts
const driver = createTurnDriver(
  { session, wording, say, write, sanitize, askSelect, askLine, inputUnavailable, runTurn, showProgress, clearProgress,
    showToolStep, approvalMemory, actionScope, messageScope, recordDeclinedRequest, present, price, formatNextSteps, errorText },
  '▌ ', false)
await driver.handleTurn('hello')
const { dispatchOne, routeMessage } = createLineDispatcher({ commands, isQuit, endSession, say, close, handleTurn: driver.handleTurn, driver, goalGraphEnabled, steering, logQueuedMessage, enqueue })
```

The surface supplies reading and writing, the assistant call, progress drawing, the approval memory and the app's wording and presentation of a result (`wording`, `present`, `errorText`). Trace, source, plan and usage types are type parameters or ports. No `node:*`, no DOM.

## Input editor

The state and key handling of a multi-line input box with history, as plain functions over one `InputEditorState` (`value`, `cursor`, `history`, `historyIndex`, `pendingDraft`). `applyEditorKey(state, input, key, wrapWidth, promptActive)` gives the next state and, when Enter sent the draft, the line to send (`{ kind: 'chat' | 'prompt', line }`). Enter after a backslash makes a newline; Up and Down move between wrapped rows first and recall earlier lines only at the first or last row; while a question is asked there is no recall and the answer is not kept in history. `insertEditorText`, `pasteText` (line ends normalised) and `clearDraft` (drop the draft, keep the history) cover typing, paste and a question appearing. The layout is `text-edit-buffer`; the surface keeps the one state value and draws it.

```ts
const [editor, setEditor] = useState(emptyInputEditor)
useInput((input, key) => { const step = applyEditorKey(editor, input, key, width, asking); setEditor(step.state); if (step.submit) send(step.submit) })
```

## Memory command

`runMemoryCommand(args, ports)` runs `/memory <words>`: it routes them (`routeMemoryCommand`), asks the memory for what the request needs through the ports (confirm or reject a pending guess, forget a fact or the digests, the audit history and events, the archive, the on/off switch, undo, consolidation proposals) and returns the text to show. An export is the surface's to write, so that route calls `ports.exportMemory` and returns nothing. The usage lines, the "audit log still holds its text" note and the proposal listing are worded here; the formatters of the app's outcomes are passed in `ports.format`.

```ts
const text = await runMemoryCommand(['forget', '3'], { forgetFact, auditLogEnabled, format, /* ...the other reads and changes */ })
if (text !== undefined) print(text)
```

## Chat app state

The decisions of a chat screen, pure: `liveTurnReducer` (start, progress, token, tool step, end), `resolveEntry`, `removeUndoneEntries` (what an undo takes off the screen), `decideSubmit` and `splitCommand`, `settingsSaveTiming` and `mergeQueuedSettings`, `declineHandling`, `planTurnEnd` (what is released when a turn ends), `turnEntryFor` (the entry a finished turn leaves, without its id), `accumulateUsage`, `gatherHealthChecks`. The screen holds the state and draws it.

```ts
const [live, dispatch] = useReducer(liveTurnReducer<Progress, Step>, undefined, initialLiveTurn<Progress, Step>)
dispatch({ type: 'start', stoppable: true, at: Date.now() })
const draft = turnEntryFor(presentTurnResult(result), message, { result, toolSteps, memoryInjection, defaultEscalationReason })
setEntries((prev) => [...prev, { id: newId(), ...draft } as ChatEntry])
```

## Memory panel actions

`loadMemoryPanelData(port, sessionId)` loads the panel's reads together; `memoryPanelActions(port, sessionId)` gives one function per panel action (confirm, reject, forget, undo, restore, export, consolidate, switch saving or mode) that calls the port and returns the line to show; `loadDiagnosticsData` loads the diagnostics section. The port is any object with the assistant's memory methods.

```ts
const actions = memoryPanelActions(assistant, () => sessionId)
setMessage(await actions.forget('2', true))
```

## Write job wording

The sentences and small decisions around a Write job: `jobEndLines`, `spendDelta`, `attachUsageToLastReply`, `modelConversation`, `chatWorkKind`, and the wording of a draft, edit, suggestion, style summary, verification, check, publish and file notices. The app's own wording of a section change is passed in.

## Write chat turn

The effect sequencing of the Write screen over ports. `runWriteJob(ports, label, work, { announce, doneNote, kind, saysDone })` is a job's life: the writer's line, progress, the job, what it says when done, stopped or failed, lines held until the model was called, the usage line. `sendChatTurn(ports, state, input)` is one chat message: read what it asks for (Auto), read pages it points to, then edit, draft, suggest or answer, with the undo each change carries. `resendLastTurn` undoes the last reply's change and sends the message again. `verifyInRepoFlow` and `pickRepoFolderFlow` attach a repository or folder and check the claims against it. `dropFilesFlow` adds dropped files (making the article first when none is open). `importArticleWork` and `openPageWork` are the work of an import. The screen holds state and JSX and passes setters, refs and services as ports.

```ts
await sendChatTurn(ports, { draft, chatInput, chat, mode, view, activeId }, { override, nameOpen, nameClose })
verifyInRepoFlow(repoPorts, 'github.com/owner/repo')
```

## Command outcome

`answerChatCommand(message, ports)` tries the slash commands a chat screen answers itself, in order: `/why` and its siblings (`explanationCommand`), `/project` (`projectCommand`), `/email` (`emailCommand`) and `/undo-action` (`undoActionCommand`); each returns whether the message was one, so the screen sends anything else to the model. The parsing and wording are the shared command modules', passed in as ports; the part decides the order of the calls (the composer is cleared, the answer is shown, then a project choice is saved). `mountChatApp(ports)` is the first mount: load the saved settings, read the host environment, apply them, show a configuration problem or build the assistant, bring the stored conversation and a saved plan back; it stops when the screen has gone.

```ts
if (answerChatCommand(message, commandPorts)) return
void mountChatApp(mountPorts)
```

## Chat turn run

`runChatTurn(ports, message, request)` is what a chat screen does around one model turn: say so (with the Retry fields) when there is no assistant, start the live turn, call the assistant with callbacks that feed the live state and the plan tasks, show what the shared presentation made of the result, refresh the plan views, turn a failure into an error entry that Retry can send again, and at the end release what was held back while it ran (messages sent mid-turn, declined approvals, settings saved mid-turn, the steering queue). The presentation, the error classification and the screen's state are ports.

## Settings save

`saveChatSettings(ports, patch)` is a Save click after the form has prepared its patch: while a turn runs the patch is merged into the queued one and applied the moment the turn ends; otherwise it is stored, read back, resolved, shown, checked for an unusable limit, and the assistant is rebuilt on it. `applyHostAnswer` shows what the desktop host allows and turns a declined shell request off in the settings.

## Chat session actions

`undoLastTurnFlow`, `clearConversationFlow`, `exportTranscriptFlow`, `deleteAllDataFlow`, `openPanelFlow` and `memoryPanelActionFlow` are the header and panel actions of a chat screen around the assistant: undo the last exchange (with a notice that clears itself), end the conversation and reset what the screen derived, export a transcript that has something in it, delete everything the browser keeps after a yes, open a panel as loading and then with data, and run one memory action with its busy flag and reload. `submitChatMessage` is what Send does with the composer's text (a command the screen answers, the setup prompt, a steering message while busy, or a turn) and `declineApprovalFlow` what a declined approval does (resume a staged action, or record the decline now or when the running turn ends). Each does nothing while the assistant is starting.

## Settings form

`settingsFormReducer` holds the edited copy, the message above Save, the saving flag and the folder picked; `submitSettingsForm` is a Save click (prepare the patch, show the message or send it while saving); `layerGroupViews` turns the layer list into rows; `positiveNumberOrUndefined` and `positiveIntegerOrUndefined` read number fields.

## Panel views

Rows and labels of the small panels: the memory panel (`MEMORY_MODE_OPTIONS`, `pendingFactRow`, `historyRows`, `digestLine`), the goals panel (`taskSummaryText`, `threadBadge`, `goalsPanelState`), search hits (`roleLabel`, `hitAriaLabel`) and the plan graph export (`planExportMeta`, `isViewerReady`). What a panel still decided for itself: `listSelector` (the 1-based number a button passes), `memoryPanelLists` (the optional lists with their defaults), `searchHitView` (a hit as plain text with who, when, accessible name and snippet), `runSearchFlow` (a blank query clears, a failure is reported and passed on) and `goalThreadRow` (badge, visibility and siblings labels).

## CLI handlers

`createCliHandlers(ports)` builds the dispatch table of a line-based surface's slash commands (`/why /layers /sources /steps /plan /help /clear /new /status /export /undo /undo-action /memory /search /goals /model /project /email /cost /doctor /config /checkpoint`). It holds the decisions: the route of `/plan` (graph pane or static render, sketch with the usage priced, the pending approval or the goal tasks), which probes `/doctor` runs for which backend, the order of the reads behind `/status`, `/cost` and `/memory`, one confirmation for a staged revert, an export that fails being reported and not thrown. The surface passes the assistant as a getter (it may be rebuilt after a settings change), `say`, the file write, the terminal size and the formatters, explainers and settings store of its own types.

```ts
const commands = createCliHandlers({ session, say, assistant: () => assistant, driver, sessionId: 'cli', exports: { writeFile, /* ... */ }, doctor, config, layers, /* ... */ })
await commands['/status']!([])
```

## Turn start and correction

`startTurn({ options, start, traceStart, startMessage, logUserMessage, logGateRetry, checkSpend, traceRefused, refused })` is the start of a chat turn in its fixed order: reset, trace, the bookkeeping of a new message (the correction budget is full again), the log lines, then the spend ceiling check. A call that continues a turn which already passed the check (a resume by id, the correction of a delivered reply) is not checked again. A turn over the ceiling comes back as `{ admitted: false, result }` (the app's own result for it), with no model call made. `turnSignal(options)` is the stop signal of a fresh turn (a resume by id is not stopped by it); `correctionOptions(options, sessionId)` the options of the one automatic correction (every resume id cleared); `isAcceptedCorrection(status)` whether a correction's result replaces the reply (finished, or paused for the person).

- **Outputs:** whether the turn is admitted, or its refusal result. **Effects:** only through the ports. **Failure:** an error of a port goes out unchanged. Support in the four frameworks: missing.

## Turn entry stages

`createEntryStages(ports)` returns the stage functions `goal_scope`, `resume_action`, `resume_clarification`, `resume_plan_approval`, `plan_mode` and `plan_gate` for `runTurnStages`. The goal thread is scheduled only for a call that carries a steering channel; a staged action, clarification (one raised while drafting a plan, or an ordinary one whose validated answer may become the turn's message) and plan approval resume by id; plan drafting takes the turn while it is the session's exclusive mode, and a plan-shaped message enters it when the rollout switch is on and no plan is active. The stores, the drafting calls and the wording are the app's, reached through ports that receive the turn's state.

## Turn prepare and standing rules

`runPrepareStage(ports)` reads, in a fixed order, the writer block, the transcript, the facts, the reminders, the recall pointer and whether memory is off, and builds the system prompt with the app's `compose`; it returns the transcript, facts, known fact keys, recall block and prompt. `runStandingRulesStage(ports)` resolves the opt-in layers (handed on before anything else is read), records and tells the model the rules the user stated or lifted, answers a message that only asks about the plan from its recorded state (the plan is kept out of the run), and sets a stuck plan aside unless the message carries it on; a plan question takes precedence over setting aside. It returns the text to append to the prompt and the plans. Which rules a message states, the wording of each block and the plan record are the app's.

## Loop pause

`createLoopPause(ports)` returns `buildPauseResult` and `loopResumeOptions`, the two functions that call each other when a tool loop stops: a staged action waits for approval (or is applied at once under the skip switch, or for the running step of a trust-approved plan, never for a batch confirmation), or the loop gave up and the turn escalates; the options of a loop resumed after an approval hand a further pause back to the first, under a high-risk classification and with the user message already recorded. The approval service, the result shapes and the log lines are the app's.

## Sources read and session clear

`createSourcesReadRecord(limit = 60)` keeps, in memory per session, what the session's turns read (`tool: target`, oldest first, the newest entry not repeated, only the newest `limit` kept) for the check of a later reply; `get`, `note`, `clear`. `clearSessionSequence(ports)` ends a conversation in a fixed order: forget what it read, write its digest (the digest conversation closes even when that fails), a last awaited review, reset of the review trigger, deletion of the conversation, and a consolidation that starts without being awaited and whose failure is swallowed. Each switch is read when its step is reached.

## Text update order

`runTextUpdate(before, markdown, { analyze }, ports)` is the order of what happens when the writer's text changed: reconcile the sections, refresh the structure (title, suggestions, comments, stale links), follow the claims to their sentences (a claim whose sentence is gone is dropped only when no extraction follows), keep a checkpoint of a large rewrite, save; then, unless analysis is off or no section changed, extract and check, resolve what the edit means for the other sections, and save again. Every step is a typed port; the part holds the order and the decisions.

```ts
const outcome = await runTextUpdate(before, markdown, { analyze: true }, { reconcile, refreshStructure, followClaims, snapshotsFor, build, save, startOutcome, extractAndCheck, resolve, finishOutcome })
```

## Repository search verify

`runRepoSearch(ids, { batchSize, shouldStop, onProgress }, ports)` verifies claims against an attached repository: the index is built once per reader and dropped when it failed or was only partly readable (more than 5 files and 5% unreadable is refused with the reason), the claims go in batches of 25 by default, a stop is honoured between batches, progress is reported before each batch, a batch whose search throws marks its claims `could_not_check` with the reason, and each result is recorded through `ports.record`.

```ts
const entries = await runRepoSearch(claimIds, { shouldStop }, { reader, cachedIndex, startIndex, dropIndex, claimsOf, search, record })
```

## Turn delivery

`createTurnDelivery(ports)` returns `(result, { sessionId, userMessage, options, writesBefore }) => Promise<result>`: the shared delivery of a finished turn with the reply audit wired over the call. The sources it read join the session record, a forged action record is removed, the reply is logged, the audit may correct it once under a bounded budget (the correction runs under the call's options marked as a correction, `onToken` gets a marker line first, and a correction that throws or does not finish keeps the delivered reply with the notice), next steps are proposed and their usage folded in, the spend is recorded, the post-turn hook runs unless the call resumed something by id, and the turn is closed. `readNextStepContext(ports, sessionId, opts)` is the best-effort bigger picture for the next-step proposers (empty when a read fails). The audit's input, the log wording, the next-step call and the hook are the app's.

```ts
const deliver = createTurnDelivery({ sourcesRead, forgedRecord, replyLoggedEarly, log, replyLine, auditEnabled, audit, proposerKind, nextSteps, recordSpend, afterDelivered, traceEnd })
const result = await deliver(turnResult, { sessionId, userMessage, options, writesBefore })
```

## Harness stage ports

`harnessStageInputs(ports)` (and `runHarnessStageWithPorts`) builds the inputs of the shared harness stage: sources and batch budget a proposer gathered are read back after the run (an empty list means none), result builders get those reads with the usage so far and its sink, the review notice is added only when a note was never drained, and the tool loop stopping for approval goes through `asLoopStop`, `beforeStopResult` and `stopResult`. Generic over the outcome, result, source, budget, usage and stop types.

## Turn interpretation

`interpretIntentWithPorts(params, ports)` reads a message at the start of a turn and returns one of four decisions, writing nothing and tracing nothing: `bypass` (a per-task plan cancel, handled before any classification so it spends no model call), `needs_question` (the request names no specific action, so a question is asked before anything is staged), `needs_approval` (the message-level gate) or `proceed`. A medium-risk reminder request stores a record at once only when no tool loop will offer the reminder tool; an explicit go-ahead is never re-questioned; an unknown risk (the classifier failed) stays on the approval gate. `resolveTasksWithPorts(params, ports)` says which tasks a non-trivial turn runs: the message as one task, the decomposition when it is on, the active plan's steps (a question about the plan keeps the plan but runs one task; an abandon request drops it), and a reframe of a single non-low task's description. The classification, the plan store, the results and their wording are the app's.

## Turn presentation

`presentResult(result, wording)` decides once what every surface shows for a finished turn: a reply with its hints as data, an approval card (an action with its labels, or the message gate), a clarification (falling back to an escalation when it has no questions or id), a plan approval (an escalation when its id is missing), an escalation or a cancel, each with the reason there is no harness trace. The wording (default reasons, labels, the no-trace sentences) is given as `PresentationWording`.

## Turn results

The steps every result of a turn shares. `recordExchange(ports, input)` writes the user message and the reply, signals the reply is ready, checks the message's facts and returns the contradiction notice, in that order. `savePlanProgress` saves a plan's progress and traces it. `pacingReply(reported, next)` is the reply and note of a plan-pacing stop. `escalationReason(blocker)` is the question with its choices, else the missing information, else the reason. `syncGoalThreadEvidence`, `syncGoalThreadSafely` and `completeGoalThread` land a run's task evidence on the goal thread looked up by id (next steps proposed once, when the sync carries the thread to done and a failed proposal means none; the safe entries report a failure through `failed` instead of throwing).

## Session commands

The selectors and sentences of `/memory` and `/plan`: `parseListIndex` (1-based), `asCategory`, `confirmPendingFact`, `rejectPendingFact`, `forgetListedFact`, `forgetArchivedFact`, `acceptMemoryProposal`, `dismissMemoryProposal`, `restoreArchivedMemory`, `undoMemoryChange`, `sketchWithSpend` (a plan sketch is spend-checked before the call and its usage recorded) and `readPlanGraph` (the goal graph when it has threads, else the plan, null on failure). The stores are ports; the facts are a type parameter.

## Startup checks

```ts
const failure = startupProblem({ dataDir, configProblem, approvalMode, stdinIsTty })   // a message, or undefined when the app may start
if (failure !== undefined) throw new StartupError(failure)

const prompt = createLazyPrompt(() => createInterface({ input, output }))   // opened on the first question
await runFirstRun(options, { ask: prompt.ask, log, save }); prompt.close()
```

A configuration problem is reported before a missing terminal. Finding the problem, what is thrown and what prints it stay the app's.

## File app stores

```ts
const { memory, experienceStore, checkpointStore, reminderStore } = await createFileAppStores(backend, dataDir)
```

The four stores live in the fixed sub-folders `transcripts`, `experience`, `checkpoints` and `reminders` under `dataDir`: that is the layout existing installs read, so it is set here and nowhere else.

## Failure hint

`failureHint(backend, { check, signIn }, signInBackend?)` (`failure-hint.ts`) is what to try after a model call failed, chosen by the backend and never by the wording of the error: the backend that fails when the person is not signed in (`claude-cli` by default) gets `signIn`, every other one gets `check`. The words are the app's.

## Answer reading

`listAnswer(key)`, `objectWithList(key)` (`answer-reading.ts`) are the `read` of `askAndApply` for the usual answer shapes: the array at one key, or the whole answer object when that array is there; anything else is undefined, so the step gives its failed result. `textOr(value, fallback)` is a model's string, trimmed, or the fallback when it is blank.

## Link graph

`drawLink`, `proposedLink`, `wouldCycle`, `nextLinkId`, `clampConfidence` (`link-graph.ts`) are typed links between the items of a record, generic over the app's link type. A link the person draws is origin `drawn` and a model can never change it; drawing one a model only proposed confirms it; an already existing one and, for the kind named `acyclic`, a circle are refused with the app's words. A link a model proposes gets its id, a confidence clamped to 0..1 and origin `proposed` in one place. The app builds its own link from the base with `make`.

The same links can be the dependencies between the items of a tree (`work_tree`): the scope `{ kind, type }` says which links they are, and `from` comes before `to`. A link on a parent means all of its leaves (`leafDependencies` gives the pairs, each with its link id, where the app keeps a lag or a note). `checkDependency` refuses a new link on itself, to an unknown item, between an item and one above it, or closing a circle among the leaves, and returns the leaf ids of the circle and the links that make it; call it before `drawLink`, without `acyclic`, which only sees the links as written. `dependencyProblem` checks a whole tree with its links, so ask it about the items after a move, indent, outdent or import. `dependencyPredecessors` and `dependencySuccessors` give the direct neighbours as leaves, and `readyItems(items, links, scope, { finished, eligible? })` the leaves that can be started now; whether a dropped item still holds others back, or a start date is reached, is the app's rule.

## Impact resolution

`applyImpact(meta, answer, changed, ports)`, `applySourceImpacts`, `linkedItemIds`, `openingOf` (`impact-resolution.ts`) are everything around the judgement of what else a change touches. The model's `affected` list flags items for review (ids it made up are skipped and reported, a changed item is never flagged itself, an item is flagged once, and a refusal of the app's rule is reported); its `newLinks` are added only when both ends exist and the link is new. A changed source's per-claim judgement marks a claim for a re-check and, when likely wrong, flags its section. The prompt and the record are the app's.

## Idea list

`addIdeaToList`, `setIdeaStateIn`, `editIdeaIn`, `nextIdeaId` (`idea-list.ts`) keep a record's list of ideas: an idea needs text, may be tied to a known section, may not repeat one that is not dropped, and putting it back to open forgets where it was used. Generic over the idea type; the words and the state names are passed in.

## Issue batches

`issueCount`, `renderIssueLines`, `spanTouches`, `clipItemLabel`, `pickCheckTargets` (`issue-batches.ts`) work on what needs the person's attention in batches: count them, say them as plain lines for the answering model (a few per group, how many more are open, then those that need the person's choice), test whether a span touches a stretch of text, and pick the next claims to check (factual ones no check backs yet, in text order, up to a limit, named ones even when backed). Which item is in which batch is the app's.

A finding adds to an item of a batch: the item it is about, a kind, a severity, a reason, and optionally the operations that would fix it. Findings come from the app's code checks and from a model review: `readFindings` is the `read` of a [judge](#judge) for the latter (unknown items, kinds and severities are left out; one unreadable operation drops all of that finding's operations), and `gatherFindings` puts both together, most severe first, saying when the review failed. `createFindingDismissals(store)` remembers dismissals by item, kind, `about` and `basis`, not by the reason's wording; give `basis` a fingerprint of the item so a dismissal lapses when the item changes. `findingBatches` turns findings into batches for the functions above. Nothing here applies an operation: pass a finding's `ops` to an [operation batch](#operation-batch). A reason may hold text taken from the items; an app that says it to a model wraps it as outside content.

## Text source attach

`attachSourceToRange(record, unit, ports)` (`text-source-attach.ts`) attaches a source to the text under the cursor: to the claims whose text overlaps it, or to a new claim made for it in the section it lies in. The links are hand-drawn, a drawn link replaces a proposal, and a claim with no source is marked as having one. Generic over the record; the claim, the link and the words are the ports'.

## Capture turn

`captureAndStore`, `recordMessage`, `buildCaptureContext`, `createMemoryCapturePort` (`capture-turn.ts`) are one turn of chat-held state: what a message adds (comments, decisions, corrections) is read by the app's own step and stored per article; a message that cannot be placed is held until the person says which article; the system prompt gets the record, the article text (clipped, wrapped as outside content when asked), the ideas, the style, the sources and what is still open, in that order. A failure of any kind gives the not-captured note, so an assistant cannot claim something was saved that was not. The port, the steps and the words are the app's (`CapturePort`, `CaptureSteps`, `CaptureWords`).

## Store capture port

`createStoreCapturePort(store, rule)` (`store-capture-port.ts`) is the capture port backed by a record store: each text's comments and corrections live in its own record, the active text and held changes in the settings; loading gathers every record, saving writes only the texts the message changed, each in its own turn through `rule.write`.

## Comment ops

`applyCommentOps`, `findComment`, `mergeCommentRecords` (`comment-ops.ts`) keep the comments, decisions and corrections a person states in chat, per article. A comment is found by its id or by the person's label (the latest wins); a decision ends the conflicts its comment was in on both sides; a conflict is always mutual; an op that cannot be applied is reported, never dropped silently. `mergeCommentRecords(current, base, next, ids)` keeps a change made to the same article in between (what was read, what is to be saved, what is stored now). Ids and stored shapes are the app's.

## Proposal batch

`acceptFromEnd(record, text, proposals, accept)` (`proposal-batch.ts`) accepts several proposed replacements in one go, from the end of the text to the start so an earlier one keeps its place; one that no longer fits is skipped and counted. The single accept is the app's.

## Chat edit flow

`runChatEdit(savedAs, ports)` (`chat-edit-flow.ts`) is the skeleton of a chat edit: save the present text as a version first, ask (the listener hears `asking`), drop the answer when the person stopped the run, end with the app's failed result on a failure, else apply (`applying`, with a short note). The question, the apply step and the result shapes are the app's.

## Source upkeep

`importPageAsText`, `importFileAsText`, `keepSourceLines`, `recheckSources`, `recheckFolderSources`, `findCandidates` (`source-upkeep.ts`) look after a text's sources over ports: open a page or a file as a new text, keep only some lines of a source (a dropped file can be narrowed, not widened), read the web sources again (at most 30, one after another) or the files of a folder, and look for pages that might back a claim (a web search on the claim's own words, pages already stored left out). What a source is, how a page becomes text and every refusal's wording are the app's.

## Pending resolution

`resolvePendingActionOnce(ports, { sessionId, transcriptKey, pendingActionId, approved, userMessage })` is the order of resolving a staged action by id: a stored batch confirmation goes to `ports.resolveBatch`; otherwise the paused loop is taken out of storage (single use, put back when the apply fails). A decline discards the record, records a declined undo's user line first, says what was not run (`declineReply(afterEarlierAction)`) and offers the next action of a chain. An approval applies, replies with the receipt (write, undo, email) or the app's reading of a command's output (`explainShell`, the one model call), logs, records the action, continues the paused loop (`continueLoop`: a final answer or a pause the app turns into a result; a failed resume falls back to the plain reply), says what a finished chain changed (`chainSummaryReply`) and offers the next action. `resolveBatchConfirmation(ports, state, approved)` discards the stored state, traces the mode, and either declines with the probed results only or resolves the rest (no re-probing) and writes one reply; the token usage of the resumed calls is added with `addTokenUsage`. The stores, the apply, the wording and the result shapes are ports. Throws when no workspace is configured.

## Article ops

`createRecordOps(port, table)` turns a table of operations into methods. `port` is `{ get(id), save(id, record) }` (get throws when there is no record); each table entry is `(record, ...args) => saves(newRecord, result) | gives(result)` (it may be async and may throw). The method is `(id, ...args) => Promise<result>`: load, compute, save only when the outcome has a record to save, give the result. Typed from the table (`RecordOps`), so an operation's argument list and result type are those of its entry. Used for the get-compute-save family of an article service (set a review, add or remove a link, edit a comment, a source or an idea, the scratchpad, the brief, publish).

`declaredOp(spec)` writes an entry as data instead of a function: `{ kind: 'set_field', path, arg }` puts the argument at `arg` at a path of the record (`['meta', 'scratchpad']`); `{ kind: 'patch_item', list, set, missing }` finds the item whose `id` is the first argument in the list at `list`, sets each named field (from an argument, `blankIsUndefined` trims to undefined, or a fixed `value`) and throws `missing` (`{id}` replaced) when there is no such item. `{ kind: 'remove_item', list, refs? }` takes the item with that id out of the list (and, with `refs`, out of the id lists the others keep in that field); `{ kind: 'pick_index', list, missing }` gives the entry at the index that is the first argument and saves nothing. A field may also come from `{ unset: true }` (undefined: JSON cannot say it), `{ now: true }`, `{ item }`, `{ mapItem, map }` or `{ object }`. The first three kinds save and give no result. Everything off the path is shared with the old record, not copied. Entries that compute something else stay functions in the same table. A design declares such entries as `record_ops` (`fn: { part: 'parts.article_ops', export: 'declaredOp' }`, `config`: the spec) and the generator writes the typed table.

## Article judges

The model-judged steps over an article record and the issue batches. `proposeSectionDependencies(input, call, config)` asks once for dependencies between sections and adds each as a proposed link after four checks (both sections exist, not itself, not already there, no circle for the first kind). `proposeSourceClaimLinks` does the same for `supported_by` links from one stored source to factual claims. `resolveSectionImpact` asks which sections a change affects (stored links choose which sections are sent whole, the rest as an opening) and applies the answer with the record's own `flagSection` rule; `assessSourceImpact` judges each claim citing a changed source (`none`, `recheck`, `likely_wrong`) with the record's mark rules. `suggestNewIdeas` asks for up to `max` ideas and adds each with the record's own `addIdea`. All five take `call` (`{ client, model, onUsage }`) and give the step's failed result when the model fails or answers unreadably; the article text is wrapped as outside text. The prompts and the call types are `config`. `collectIssueBatches(meta, rules)` groups what needs the writer (suggestions, comments, checkable and unsupported claims, sections, links, stale suggestions) in that order with the group titles from `rules`; `recordInRange` cuts the record to one text range. Used by the Write article logic files.

## Approval gate

`evaluateRiskGate(input, words)`, `evaluateAbandonGate`, `canRememberUnlessUnknown` (`approval-gate.ts`) are the deterministic gate for a turn's message-level risk: a risk that could not be assessed asks (fail safe), HIGH asks, a bulk reminder asks, the rest is allowed. The decision is recomputed from the signals and never read from a boolean the model supplied. Abandoning a plan takes effect only when a plan is active; "do not ask again" never covers a risk that could not be assessed. The reasons' words are the app's.

## Steering notes

`strategyHintFor(hints, fallback, strategy)` and `revisionNoteFor(verdict, prefix, rule)` (`steering-notes.ts`) are the notes a run leaves for its proposer: a hint looked up by a strategy's name, and a revision note for a reviewer's verdict only when it is worth a second answer (the top severity always, the middle one only from one lens). The table, the prefix and the sentences are the app's.

## Task list

`toTaskList(tasks, fallbackRiskLevel)` (`task-list.ts`) turns a flat task-spec list into the harness's tasks: a task's own risk level, else the fallback (one level or a function of the description); status defaults to PENDING and a resumed plan keeps its completed tasks so their dependents are not blocked.

## Tool yield

`yieldOfToolResult(toolName, text, ports)` (`tool-yield.ts`) says whether a web tool result was productive or a dead end with no model call: the empty-search literal is always a dead end, anything else is productive. `ports.looksLikeDeadEnd` is an optional check an app may add; none ships.

## Answer claim

`assembleAnswerClaim(input)` (`answer-claim-build.ts`) builds the honesty signal of a reply from signals the layers computed: evidence, confidence (the lower of strength and feasibility), freshness (the oldest evidence), source, and a verification status. `contradicted` beats everything, no evidence is `no_evidence`, `verified` needs a passed layer with no critical failure and, when the reply-vs-results check is on, a grounded verdict. A discrepancy the check found is kept as one sentence.

## Name list

`findNameList(message, rules)` and `nameShapedLine(line, rules)` (`name-list-detector.ts`) find an explicit list of lookup targets with no model call and fail closed: lines that read as names after a numbered or bullet marker, the longest run, at the minimum length. Patterns, connector words and limits are the app's.

## Scripted client

`createScriptedClient(script, ports)` (`scripted-client.ts`) is a deterministic model client for tests and demos: structured calls are answered by the app's intercept, then by the first side call whose marker the system prompt contains, else by the next scripted response; running out throws.

## Injected failure

`injectFailureIntoProposer(proposer, settings, words)` (`injected-failure.ts`) wraps a proposer so a benchmark gets a stall on purpose: recurring failure records and an observation seeded on the first call, failed executions for the first iterations, a bounded number of real calls, then the last answer replayed as completed. Eval support only.

## Keyword pick

`lookupOwn(all, name, describe)` (`keyword-pick.ts`) is the safe lookup of a name that may come from model output: an own property only, so "constructor" is not found; an unknown name throws `describe(name)`. (The keyword-counting picks were removed 2026-12-09 with the other word-list parts.)

## Resend transport

`createResendTransport(options, deliveryError, endpoint?)` (`resend-transport.ts`) delivers one message through the Resend HTTP API: one authenticated POST of sender, recipients, subject and plain text, in Node and the browser. A network failure and a non-success answer become the app's delivery error (the first 300 characters of the answer as detail); a success returns the provider's id. The key and the sender come from the app's settings, never from the model. Staging and approval before a send are the app's.

`emailSenderFor(settings, { smtp, resend })` (same file) is which transport the settings name: undefined when email is off or has no sender, the SMTP builder's result when the provider is `smtp` and host and port are set (auth only when user and password are both set), the Resend builder's when the provider is `resend` and the key is set, otherwise undefined. The two builders are the app's (the SMTP one is Node-only, so a browser build leaves it out and gets undefined for `smtp`).

## Partial delivery

`partialDeliveryOf(error)` (`partial-delivery.ts`) reads who did and did not get a message from a transport's `PartialDeliveryError` (undefined for any other failure), and `partialDeliveryReport(subject, delivery)` words it. Whoever carries out the approval of such a send closes it: the message is never handed over again as it is.

## Grounded sketch

`runGroundedSketch(request, ports)` (`grounded-sketch.ts`) is one lightweight plan sketch as advice, never a commitment: an optional bounded read-only investigation becomes a grounding text, one model call makes the sketch, the listener hears that one was made, and the result or the lack of one becomes the app's reply. It stores no plan and stages nothing for approval.

`loadChainedApproval(ports, sessionId, nextPendingActionId, previousOutcome)` gives the prompt for the action chained to a resolved one (`chainedApprovalReason` led by the previous outcome, the debug-log line, the app's needs-approval result). Undefined when the linked record is missing, cannot be loaded (reported, never thrown) or is of a kind never chained.

`resolveCategoryFlow(rules, ports, bundle, model)` resolves one category from a table of data (`IssueRules`): `accept_all` accepts every waiting suggestion; `update` counts what it will touch, applies a change to the record and reports `n verb`; `check` runs at most `limit` support checks and saves once if any ran; `suggest` picks the items, says `empty` when there are none, otherwise asks for suggestions with `instruction` (`{lines}` replaced by one line per item) and the refs, and reports how many were added (a `failed` status gives the ports' `failed` note). The wording is the table's; the model calls are the ports'.

## Article flow ports

The ports objects of the verification flows of an article service, over the service's accessors (functions with the article id first). `createRepoSessions({ combine, buildIndex })` keeps the repositories attached per article (`attach` replaces by name, `detach`, `names`, `count`, `reader(id)`: the only one itself, several combined) and the index kept per reader (`cachedIndex`, `startIndex`, `dropIndex`). `repoSearchPorts(sessions, id, { claimQuotes, search, record })` is the port set of `runRepoSearch`; `repoRecordPorts(id, reader, index, maxPassageChars, { setLookup, addCodeSource, attachProposed, settle })` that of `recordSearchResult` (address `reader.addressOf(file)` or `<name>/<file>`); `webVerifyPorts(id, accessors)` that of `verifyClaimOnWeb`. `bindId(id, table)` gives every function of a table the id as its first argument.

## Mail HTML rules

The string rules of the safe mail reader (`mail-html-rules.ts`): `MAIL_ALLOWED_TAGS`, `MAIL_DROP_WITH_CONTENT`, `MAIL_PRESENTATIONAL`; `safeStyleText({ tag, style, align, bgcolor, colorAttribute })` keeps only formatting that passes a strict pattern (colour, weight, alignment, sized text, padding; no `url()`, no position, no negative margin) and returns a style value; `isHiddenStyle` says whether text is invisible (display none, zero size, text colour equal to its background); `linkTarget` keeps only http, https, mailto and tel targets; `linkMismatch(text, href)` flags a link whose text names another host; `mailLinkMarkup`, `mailFrameDocument(body, allowRemoteImages)` (a CSP that loads nothing) and `plainTextAsMailHtml`; `senderMismatch(from)` flags a display name that shows another address. All take strings and return strings or booleans. The DOM walk that reads elements and calls them stays in the app (a DOM parser is a platform binding). This is a safety path: a value that does not match is dropped, never passed through.

## Sample plan

`sampleNineTaskPlan()` (`sample-plan.ts`) returns a nine-task plan with every task status (complete, running, pending, human required, blocked, failed, cancelled) as plain data, for demos and the plan viewer's tests. The app turns it into its viewer snapshot.

## Scripted search fixture

`fixtureRequestMessage`, `fixtureModelScript`, `fixtureSearch` (`scripted-search-fixture.ts`) build the test doubles for a batch of list items from a table of `{ item, searchYields, finalAnswer }`: the request (one item per line), the ordered model script (one `web_search` call per yield, then the answer unless the last three yields were dead ends) and a stateful search mock that plays the yields back in order. For tests and demos.

## Setting table rows

`settingDefFromData(key, data, hooks)` and `settingTableFromData(data, hooks)` (`setting-table-rows.ts`) turn a design's `settings` section into the typed `SettingDef` table: the data's fields (type, default, choices, the variable on each surface, secret, help, read-only message), then the app's hook functions (`fromEnv`, `format`) and a help text a hook carries. A hook the data declares and the code lacks, or the reverse, throws. `layerSettingsFromRows(rows)` turns `config.layers.rows` into typed `LayerSetting`s (optional fields only when present). `advisorLayerSurfaces(layers, { isId, safetyRelevant, feedsCorrection })` derives the on/off flag surface of each layer an advisor may name; floor layers, flagless layers and other ids are skipped.

## Setting rules

`settingRulesFromData(rows)` (`setting-rules.ts`) turns a design's `config.rules` into `SettingsRule` functions, in the data's order. A row is `{ when, checks }`: `when` says which settings must have which values for the rule to apply (`true` is a set setting, an array is any of those values, anything else is that exact value); each check is `{ if?, missing, message }`: when `if` holds (always when absent) and any setting in `missing` is not set, the message is the answer (`{key}` is replaced by that setting's value). The first message over all rules and checks wins, so the order of the data is the order problems are reported. `warnedChoice(choices, resolve)` is the reader of a mode word: `resolve` (the app's own function) gives the word, and a raw value that is not one of `choices` is warned about first, naming the variable, so a typo never silently becomes another mode. Pass the result to `settingsEnvView(table, rules)` or `defineSettings`.

## Turn facts

`buildTurnFactsWith(ports, sessionId, statedFacts, policyEnabled = true)` (`turn-facts.ts`) is the list of facts one turn gives: the classifier's stated facts, each with the turn's time and origin `turn:<sessionId>`, when the model-inferred switch is on (the layer policy's verdict unless a flag was set explicitly), else none. The harness bridge and the memory writer call it, so both see the identical list. No word pass runs on the message.

## Turn result assembly

`assembleTrivialResult`, `assemblePausedResult`, `assembleSuccessResult` and `assembleEscalatedResult` (`turn-result-assembly.ts`) build the result of a turn that ends ok (or escalates) in one fixed order, over the steps of `turn-results.ts`. A trivial turn writes the exchange and returns an empty but present trace. A pause saves the plan first, lands the run's evidence on the goal thread, keeps the shown answer and adds the pacing question, and grounds the answer without the note. A finished run adds the plan stop note (unless the reply already says the task was not accomplished) and a suffix, saves the plan only on that path, and grounds the full reply. An escalation records only the user message. The app reduces its checkpoint or run result to a `RunView` and supplies the ports (`ResultAssemblyPorts`: exchange, plan progress, goal sync, sources, risk state, stop note, claim builder, optional grounding).

## Assistant assembly support

`sessionKnowsFile({ sourcesRead, appliedActions, relative, relativeOf })` (`assistant-assembly-support.ts`) is true when the session read the file (`read_file: <path>`) or wrote it (`wrote <path>`), matched by workspace-relative path; a write over an existing file is refused otherwise. `consolidationOutcome(status, stagedCount, wording)` says why a consolidation run that did not happen (`disabled`, `needs_audit_log`, `failed`) changed nothing, without counting; a finished run is counted and reported as none or as how many proposals wait for the user.

## Chat staged actions

`createChatStagedActions({ versionTwo?, dirName?, maxAgeMs? })` keeps the actions a model proposes (a write, a command, an email, an undo) as `<root>/.pending-actions/<id>.json` in Chat's format, until the person says yes. `stage(backend, root, payload)` returns `{ id }` (version 1 bytes, or the version 2 superset while `versionTwo()` is on); `load`, `discard` and `sweep(backend, root, now?)` (records older than 24 hours; a corrupt record is left) do what they say. `apply(backend, root, id, run)` approves by id through the shared approve over the `trusted_by_conversation` kind and calls `run(record)`; what `run` throws leaves the record in place and reaches the caller, and an unknown id, another kind, an overlapping apply or a payload edited since staging throw. What a record does is the app's `run`; see `applyStagedRecord`.

## Chat staged apply

`applyStagedRecord({ undo, outgoingProblem?, logError? }, backend, root, id, record, { executeShell?, sendEmail? })` carries a staged record out: a write (path checked again, what was there recorded, the write, then the undo entry; a failure to record the entry is logged and does not fail the write), a command (cwd checked, workspace snapshot before and after, an undo entry from the difference), an undo (restore and remove, the reverted entry deleted, never itself logged) and an email (the outgoing-text check repeated, then the injected transport). The runner and the transport are injected; the part has no Node import.

## Chat undo log

`createChatUndoLog({ versionTwo?, retain?, dirName? })` keeps one flat entry per applied action as `<root>/.undo-log/<id>.json` (Chat's shape, newest 20 kept): `record`, `load`, `list` (newest first, corrupt skipped), `remove`, `snapshotBeforeWrite` (what a write target holds now; a binary file is not undoable), `buildShellEntry(actionId, command, before, after)` (only a truncated walk makes it not undoable) and `revertPlan(entry)`. `undoWorkspaceDiff` is the snapshot diff without new content.

## Chat action tools

`executeFileTool(ctx, stage, name, input)` runs `read_file`, `list_directory` and `write_file` (a read that finds nothing throws `ToolNotFoundError`; a write keeps the file's final newline and is only staged). `executeShellTool` resolves and checks the cwd and stages a command. `executeEmailTool(ctx, stage, { invalid, isAddress, outgoingProblem }, name, input)` checks the arguments and stages an email. Every check runs on the call's own concrete arguments, whatever the person's message said. `stage` is the app's (usually `createChatStagedActions().stage`).

## Shell output reply

`explainShellOutput(ports, applied, ctx)` turns a command's output into the reply and the transcript text: the output is injection-checked (untrusted external content), a request-looking command under a deny-all allowlist gets the containment note, the boundary tags go into the saved transcript only, and unless a paused tool loop continues one synthesis call answers from the output, falling back to the raw output when it fails, is blank or leaks a tool call. `recentTranscriptHistory(transcript, userMessage, limit = 20)` is the history for that call. The check, the call and the system prompt are the app's ports.

## Tool server support

`isLikelyEmailAddress(text)` and `switchFromEnv(env, names, whenUnset)` (first variable set wins; `1`, `true`, `on`, `yes` are on, any other value is off) are the small checks a stdio tool server needs without importing the rest of the runtime. `warnedText(text, detection)` puts the injection warning in front of flagged text; `wrapUntrusted` wraps it.

## Work tree

An ordered tree kept as a flat list (`work-tree.ts`), generic over the app's item type: each item has an `id`, an optional `parentId` (absent at the top) and an `order` among its siblings. `addTreeItem`, `moveTreeItem`, `indentTreeItem`, `outdentTreeItem` and `removeTreeItem` return a new list with the affected siblings numbered 0, 1, 2 again, or a refusal code (`under_itself` for a move below itself); the input is never changed and an item that does not change is returned as is. Indent makes an item the last child of the sibling before it; outdent makes it the next sibling of its parent and leaves the later siblings where they are. Removing takes everything below and names the removed ids. `flattenTree`, `numberTree` ("1.2.3"), `treeChildren`, `treeAncestors` and `treeSubtree` read it. `rollUpTree(items, leaf, combine)` works a value out from the leaves up, so a parent's value is derived and never typed. The operations assume a tree; check a stored or imported list with `treeProblems` (repeated id, missing parent, circle) first.

## Outline edit

Editing a tree of items (`work_tree`) as an outline, with no screen (`outline-edit.ts`). `outlineRows(items, closed)` gives the rows that show, `outlineCommand(press, field)` what a key press in a row's title asks for (Enter add, Tab and Shift-Tab level, Alt-arrows move, arrows focus, Ctrl/Cmd-period open or close, Backspace on an empty title remove, undo and redo when the field has no unsaved typing). `outlineStep`, `outlineAfter` and `dropPlace` (with `dropZone` for the pointer) give the `TreePlace` for `moveTreeItem` or `addTreeItem`, or nothing when there is nothing to do. The screen, the focus and how to leave the field with Tab are the app's.

## Tree exchange

A tree of items in and out of text files (`tree-exchange.ts`). `readMarkdownList(text, { header, item, text })` reads a nested Markdown list: an optional `# heading` and `key: value` lines above it, items (with an optional `[ ]` box), and `key: value` lines indented under each item; any other indented line is kept under the `text` key. A line it cannot place is refused with its line number (`unreadable_line`, `bad_indent`), never skipped. `writeMarkdownList` writes what reads back (line breaks and backslashes in titles and values are escaped). `treeFromDepths` turns the depths into `work_tree` parents and orders, `freshIds` maps imported ids to ids nothing else uses, `writeCsv` writes RFC 4180 and puts an apostrophe before a text a spreadsheet would run as a formula, and `readJsonText` gives the line where a text stops being JSON. The keys, columns and words are the app's. It does not use `markdown_outline`, which is about headings and the section text under them.

## Calendar file

`writeCalendar(dates, { product, at })` (`ics.ts`) writes dates as an iCalendar (.ics) file of all-day events (RFC 5545): text escaped, lines folded at 75 bytes, and the id of each date kept as its `UID`, so a second import can update instead of doubling. An entry without a real date is left out. No times, time zones, repeats or alarms, and nothing is read back.

## Schedule

`scheduleTree(items, links, scope, options)` (`schedule.ts`) works a timeline out from a tree of tasks (`work_tree`), its dependencies (`link_graph`) and a working calendar. It is computed each time, never stored. `options.task(item)` reads `duration` (working days, 0 is a milestone), `notBefore`, `due`, `actualStart`, `actualFinish`, `finished` and `dropped`; `options.lag(link)` gives the working days to wait (negative overlaps). Dates are `YYYY-MM-DD` strings with no time zone, and `today` is a parameter.

- **Forward:** a task starts at the latest of the project start, each predecessor's finish plus lag, and its `notBefore` (a parent's holds for everything below). Actual dates win.
- **Backward:** from the deadline, or the computed end without one, to latest dates and slack. Unfinished tasks with no slack are `critical`. A deadline later than the computed end leaves nothing critical.
- A due date or deadline never moves a task; it only gives `lateBy` in working days. A finished task with no actual finish is not called late.
- A leaf without a duration counts as 1 and is flagged `noEstimate`. A parent's dates, duration and flags come from its leaves; its own duration and actual dates are not read.
- A dropped task (or one below a dropped parent) has no dates, but what came before it still comes before what came after.
- A milestone is shown on the day the work before it ends, or on its own day when a date or the project start holds it.
- Without `projectStart` only day numbers are given (the first working day is 1); dates and the deadline are not applied, except `notBefore` in `ready`, and `datesIgnored` says so.
- `ready` lists the leaves that can be started today. A refusal is a code (`circle`, `ancestor`, `not_a_tree`, `bad_date`, `bad_duration`, `bad_lag`, `no_working_days`); the words are the app's.

## Timeline layout

`timeline-layout.ts`: where the bars, arrows, date marks and today and deadline lines of a timeline go, and what dragging a bar asks for. The x axis counts working days, numbered as `schedule` numbers them (`projectDays`), so days off take no room.

- `timelineLayout({ rows, items, tasks, links, zoom, rowHeight, calendar?, today?, deadline? })`: `rows` are the ids that show, top to bottom; a link into a closed branch is drawn to the row standing for it. Without `calendar` there are day numbers only.
- `timelineDrag(task, 'move' | 'resize', dx, dayWidth)`: a new start day, a new duration of at least one day, or nothing.

The app draws, handles the pointer and words the dates.

## Graph layout

`graph-layout.ts`: where the boxes, summary frames and arrows of a dependency graph go, earlier work to the left. Each frame is laid out on its own, inner frames first, so boxes never overlap. The layered engine (dagre) is passed in, as for `plan_viewer`.

- `graphLayout(engine, { items, links, closed?, sizes? })`: boxes in reading order (a frame before its children), one arrow per pair of shown boxes carrying the links it stands for, and the size of the picture. A closed parent is one box.
- `graphBoxAt(boxes, x, y)`: the innermost box at a point.

## Recurrence

`recurrence.ts`: when something that repeats is due (not `schedule.ts`, which lays out a project timeline). A rule is by hand, once, every N hours, or daily / weekdays / weekly / monthly at a time in an IANA zone. Times are epoch milliseconds and the clock is a parameter.

- `recurrenceWords(rule)`: the rule in English words, for showing to a person.
- `recurrenceProblem(rule)`: why a rule cannot be used, or nothing. Check before using a stored or typed rule.
- `nextOccurrence(rule, after, anchor?)`: the first time after `after`; `every N hours` counts from `anchor`.
- `dueRun(rule, { since, now, missed?, graceMs? })`: `run`, `miss` or `wait`, the time concerned, `through` (store it and pass it as `since` next time) and `next`. However long the gap, at most one run. When a rule is switched on or edited, set `since` to that moment, so an earlier time today is not treated as missed.

A time the clock jumps over runs at the next minute that exists; a time that happens twice runs at the first only. A monthly day past the end of a month means its last day. After a change of zone, the new zone's wall clock applies, so a day already run in the old zone can run again. The app words the rule and keeps `since`.

## Scheduled runs

`scheduled-runs.ts`: `createScheduledRuns(ports)` is the runner of a run store. `tick()` carries on unfinished runs and runs what is due (`dueRun`), once however many times passed; the time is written down before the run starts. One run per item, under a lock between processes; `runNow`, `approve`, `discard`, `setOn` (counts from now) and `pauseAll` (nothing is caught up afterwards). A run over the last 24 hours' cap is recorded as skipped, `capUsd` and `signal` are given to `advance` for the host to hold, and after three failed runs in a row the item is switched off, and `switchedOffReason` says so until a person switches it. It does not wake up by itself. `createStagedMemory(store, id)` holds writes until `commit`, so what a run records can count only if it succeeds.

## Step run

`step-run.ts`: one run of an ordered list of registered nodes, on `FlowRuntime` (not a second engine). `advanceStepRun(plan, runId, ports, options)` starts it or carries it on until it ends or waits, and returns the state and clipped per-step records. A step with `onlyIf` runs only when that earlier step answered `{ yes: true }`; a step with `targets` waits for `options.approve`, with the fingerprint of what was shown, unless `ports.allowed` says otherwise when the run reaches it. `editWaitingStep(plan, runId, store, shown, change)` replaces one input of the waiting step with a person's own correction and returns what now waits, under a new fingerprint. A change of revision stops the run. Whether a step may run again after a crash is its node's `rerunSafe`; one that acted on targets and was not confirmed is reported `maybeSent` and not repeated. Keep the ended record: the stored run may be deleted, and a deleted run id would start afresh.

## Unattended allowance

`unattended-allowance.ts`: a standing yes beside `approval`, for named targets at one revision. `grantAllowance`, `allowedTargets`, `allAllowed`, `carryAllowance` (a change that did not touch what was allowed). Pure.

## Step references

`step-refs.ts`: references between the steps of an ordered list. `stepRefProblems(steps, { refs, gives })` returns every reference that is unset, points at a step that does not exist or does not come earlier, or at one that does not give a wanted kind of output. It checks only; running and wording stay with the caller.

## File lock

`file-lock.ts`: `createFileLock({ files, dir, owner, isAlive })` gives a named lock between processes sharing a local folder, over a backend with `createTextFile` (exclusive creation; `nodeFsBackend` has it). It is refreshed while held and taken over when the holder is dead (`nodeProcessAlive`) or quiet for `staleMs`. `claim` is the port of a stored flow run. A holder that slept may have lost it: ask `held()` before an act that must not repeat.

## Run store

`run-store.ts`: `createRunStore` keeps definitions and the records of their runs over keyed record stores: files (`createKeyedRecordStore`) or a `MemoryAdapter` (`createAdapterRecordStore`, for IndexedDB and memory). `update` changes one item at a time; `saveRun` applies retention to ended runs; `exportItems`/`importItems` move items as one file, overwriting nothing, with `onImport` taking away what must not travel.

## Code steps

`code-steps.ts`: the steps of a stored run that code does, and `createFunctionNodes(map)`, which turns plain functions into the registered nodes (`NodeHost`) that `advanceStepRun` runs. `createCodeSteps(ports)` gives `fetchPage` (`fetchTextSafely`, one more try, an HTTP 4xx fails), `changedSince` (`{ yes }` against the last run's text; the first run says no; a fingerprint is kept in `ports.seen`, not the text), `webSearch`, `notify` and `saveNote`. Addresses, queries, messages and titles are read from the step's `config` only; an earlier step's output is only data. What was fetched or found is raw outside text. `changedSince` records what it saw when it runs, so a later step that fails does not make the next run report the same change again. `remember: false` compares without recording; `assumeChanged: true` (for a trial run) answers yes and says `assumed`, so the steps after the question can be seen.

## Mail steps

`../mail/mail-steps.ts` (import from `@buildaharness/runtime/mail`): the mail steps of a stored run, as registered nodes. `createReadMailStep({ source, privacy })` gives `{ text, count }` for a folder, sender and time window, behind the account's privacy settings (read switched off or an excluded folder fails the step; excluded senders are left out). `createSendMailStep({ provider })` sends the earlier draft (subject and body only) to `config.to` through `mail_send`; `config.dryRun` or `dryRun` sends nothing; a failure before anything left is a `NotAppliedError`, an unsure one `maybe_sent`. It does not ask: give the step `targets` in `step_run`, and show `mailStepPreview(waiting)`.

## Model steps

`model-steps.ts`: the steps of a stored run that a model does, as registered nodes. `createModelSteps({ client })` gives `askModel` (`config.task`: `summarise` gives `{ text }`; `extract` with `fields` gives `{ fields, text }`; `judge` gives `{ yes, text }`, which a later step's `onlyIf` can read) and `writeMessage` (`{ subject, body, text }`; it chooses no recipient). The model gets no tools, earlier outputs are wrapped as outside text, and a failed or wrongly shaped answer throws, so it never counts as yes. Pass a capped client. The default system prompts can be replaced.

`createTransportProvider(deliver)` (in `mail/mail-send.ts`) is a sending provider over a plain transport (SMTP, a send API) with no mailbox: it holds drafts in memory, so the same send coordinator and send step work there. A failure of `deliver` counts as "may have been sent".

## Guards and helpers for unattended runs

`lastMomentRefusal` (`unattended-allowance.ts`) is asked just before an act that cannot be taken back: `taken_over`, `changed` (the revision moved) or `withdrawn` (a standing yes was taken back; not asked after the person's own yes). `runTickLoop` (`scheduled-runs.ts`) calls a runner's `tick` until aborted, never overlapping. `approvalCode` (`step-run.ts`) is the short code of a waiting step for a typed yes. `onlyGivenValues` (`operation-batch.ts`) wraps operation rules so a model cannot write an address or other value the person did not give. `recurrenceFields` and `ruleFromFields` (`recurrence.ts`) turn a rule into form text and back.

## Key commands

`commandForKey(commands, press)` gives the command a single key means, `filterCommands(commands, typed)` what a filter leaves, and `opensPalette(press)` whether it was Ctrl+K or Cmd+K. One table of `{ id, label, key? }` drives a screen's shortcuts, its "?" list and its command palette. A screen says `typing: true` when the key was typed into a field or a dialog is up; modified keys ask for nothing. Draw it with `CommandPalette` from chat-ui's shared-ui.

## Conversation list

`createConversationList(memory)` is the list of a chat app's saved conversations (id, title, when made and last used) in the app's memory store, beside the transcripts that `session_store` keeps by id: `touch(id, firstMessage)` adds one (titled from the message, `conversationTitle`) or marks it used, `rename` and `remove` change it, `list` is newest first, and `groupConversationsByDay` splits it into Today, Yesterday and Earlier. It holds no messages; deleting a conversation's content is the app's (`clearTranscript`).

## Text merge

`merge-text.ts`: a three-way merge for a text two writers changed (what was started from, what is in the box, what is stored), so neither silently overwrites the other. When one change is the other typed further, it is taken once.

## Key lock

`key-lock.ts`: an optional passphrase lock over the stored keys and tokens (PBKDF2, AES-GCM), with "forget the keys" as the way out of a forgotten passphrase. Given a `session` store (a tab's `sessionStorage`), `resume()` opens the lock on the next page without asking; the derived key is then held in that store.
