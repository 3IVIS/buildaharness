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
