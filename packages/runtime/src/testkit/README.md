# Test kit

`@buildaharness/runtime/testkit`. For testing an app built on the shared parts without a model or a network. Browser-safe.

## Scripted model

```ts
const model = scriptedModel([
  { when: { system: 'You review', user: 'invoice.txt' }, reply: { json: { judged: [entry] } } },
  { when: { system: 'You review' }, replies: [{ fail: 'overloaded' }, 'not json'] },
])
// any ILLMClient use; then:
model.calls        // each request: system, user, temperature, maxTokens, messages, tools, model, schema
model.unmatched    // must be empty
```

- **Choosing:** the first rule whose conditions all hold. `system` and `user` are exact substrings (a list: all of them) of the system messages and the last user message; also `tool` (offered) and `afterTool`. This routes a test script; it judges no meaning.
- **Replies:** a string, or `content` / `json`, `toolCalls`, `fail`, `usage`. `reply` repeats; `replies` are used once each. A `replies` entry may be `{ "when": { "user": "...", "system": "..." }, "reply": ... }`: it is given only to a call whose request holds those texts, and a call takes the first unused entry it fits, so parallel calls (a judge asked twice at once, a third time on disagreement) are scripted by what they ask, not by arrival order. Plain entries keep the old behaviour.
- **Other forms:** a function `(call) => reply | undefined` (also async, to hold a call with `gate()`), and `inOrder([...])`.
- **No match:** the call throws and is kept in `unmatched`, because parts that survive a failed call would otherwise hide it.
- **Several kinds of call:** give each its own rule on the opening of its system prompt.

## Cases

A case is a JSON file:

```json
{ "case_version": "0.1", "name": "second run judges nothing",
  "files": { "a.txt": "pay by Friday" },
  "model": [{ "when": { "user": "a.txt" }, "reply": { "json": { "judged": [{ "id": "a.txt", "needsAction": true }] } } }],
  "steps": [{ "run": "review" }, { "run": "review" }],
  "expect": { "calls": [{ "temperature": 0 }], "outcomes": [{ "a.txt": "written" }, { "a.txt": "alreadyDone" }] } }
```

```ts
const c = parseCase(text)
const observed = await runCase(c, ({ fs, root, model }) => ({
  run: async (action, input) => outcomesOf(await buildApp(fs, root, model).review(input)),
  decide: async (choice) => { /* answer the pending decision */ },
  records: async () => ({ /* id -> fields */ }),
}))
assertCase(c, observed)
```

- **Steps:** `{run, input, fails?}` (`fails: true`: the step must fail; its outcome is `{ failed: 'true' }` and a step that does not fail fails the case), `{decide}`, and `{write, remove}` to change the folder between them.
- **Observed:** model requests in order, records, the outcome per item for each `run`/`decide` step, and the folder's files afterwards. Error wording is not observed.
- **Compared:** only the parts `expect` has. `records`, each step's outcomes and `files` are compared whole; in `calls` the number is, and the fields given.
- **Mailbox and settings:** a case may hold `mailbox` (`folders`: names, the first is the inbox; `messages`: `id`, `from`, `subject`, `body`, optional `folder`, `date`, `thread`) and `config` (settings the app starts with). `runCase` gives the target `env.mailbox` (an in-memory `EmailProvider`) and `env.config`. `expect.notInCalls` lists texts no model request may contain (the privacy gate).
- **Seed and texts:** a case may hold `seed: { texts: [{ id, title, markdown, claims?, versions? }] }`, given to the target as `env.seed` (the target creates them with those ids; `versions: N` is N saved versions, for a design with `texts.seed_versions`). A target with `texts()` gives the app's texts as strings by key (`<id>`, `<id>#versions`, `<id>#suggestions`, `<id>#comments`, `<id>#claims`); `expect.texts` compares only the keys it names.
- **Real folder:** pass `{ fs, root }` (an empty folder; the backend needs `stat`). Everything under it counts as the app's files, so keep app data elsewhere.
- **Exports:** `observeRequest(body)` gives the same observation from an OpenAI-compatible request, and `checkCase(observedA, observedB)` compares two runs.
- **Not covered:** symlinks in fixtures, spending cap, progress, stop and resume (test those directly), a runner for the framework exports.

## Files

`fakeFs({ rename?, stat? })` is an in-memory `FsBackend` with `files`, `failWrite` and `failRead`. `gate()` is a promise opened by hand.

## Fact repository contract

`runFactRepositoryContract(name, make, { describe, it, expect })` registers the contract any `FactRepository` must pass (round trip, one commit per `apply`, a stale version rejected with nothing changed, empty versus removed, queries, bounded events, withheld text). The runner's three functions are passed in, so the kit imports no test runner. A SQLite or Dexie repository is done when it passes.
