# @buildaharness/memory

Memory for AI agents that can show where every memory came from.

It keeps a **record** of what was said and done, and works **memories** out of it: claims with their evidence and
history. What the person states plainly is used; what was inferred waits or is marked unconfirmed; what they ask to
forget is not used, found or learned again.

**You can use it on its own.** It is a separate npm package for any app or agent, whatever it is built with. It needs
no other part of [buildaharness](https://github.com/3IVIS/buildaharness), the project it comes from: no harness, no
server to deploy, no account. Its one dependency is the MCP SDK; model, framework and database connectors are optional.

| Your agent | Use |
|:--|:--|
| TypeScript or JavaScript code | [the library](#by-hand), with SQLite, [Postgres](#postgres) or a [browser store](#in-a-browser) |
| Vercel AI SDK | [the middleware](#quickstart-vercel-ai-sdk-with-claude) |
| A coding agent or desktop app that speaks MCP, including Claude Code | [the MCP server](#mcp-coding-agents-and-desktop-apps), with hooks for Claude Code |
| Any other language | [the REST server](#server) |
| Python or LangChain | the [Python client](https://github.com/3IVIS/buildaharness/tree/main/clients/python) for that server (install from the repository) |
| Already on mem0 | [alongside it, or importing from it](#with-mem0) |

**Early release (0.3).** The interface may change. It is tested with a stand-in model and with scripted scenarios on
Claude Sonnet and Haiku (`bench/scenarios.mjs`); recall has had only a small measurement. See
[Limitations](#limitations).

Node 22.13 or later.

## First try: no model, no key

```bash
npm install @buildaharness/memory
```

```js
// first.mjs, run with: node first.mjs
import { createMemory, InMemoryStore } from '@buildaharness/memory'

const memory = createMemory({ store: new InMemoryStore() })

await memory.add('I am vegetarian and I live in Gdansk.', {
  userId: 'alice',
  runId: 'monday',
  facts: [{ claim: 'is vegetarian', limit: true }, { claim: 'lives in Gdansk' }],
})

const { text } = await memory.buildContext('plan dinner', { filters: { userId: 'alice', runId: 'tuesday' } })
console.log(text) // a block for your prompt: the diet is in it, the city is not
```

Here your code states the facts. Give `createMemory` a model, as below, and it works them out from the conversation.

## Quickstart (Vercel AI SDK with Claude)

```bash
npm install @buildaharness/memory ai @anthropic-ai/sdk @ai-sdk/anthropic
```

```ts
import { anthropic as aiSdkAnthropic } from '@ai-sdk/anthropic'
import { generateText, wrapLanguageModel } from 'ai'
import { createMemory } from '@buildaharness/memory'
import { SqliteStore } from '@buildaharness/memory/sqlite'
import { anthropic } from '@buildaharness/memory/anthropic'          // or openaiCompatible from '@buildaharness/memory'
import { memoryMiddleware } from '@buildaharness/memory/vercel-ai'

const memory = createMemory({ store: new SqliteStore('memory.db'), model: anthropic({ model: 'claude-opus-5-6' }) })

async function chat(conversation: string, prompt: string) {
  const scope = { userId: 'alice', runId: conversation }             // set by your code, never by the model
  const model = wrapLanguageModel({ model: aiSdkAnthropic('claude-opus-5-6'), middleware: memoryMiddleware(memory, scope) })
  const { text } = await generateText({ model, prompt })
  await memory.endConversation(conversation, scope)                  // reads the conversation into memories
  return text
}

await chat('monday', 'Remember that I live in Gdansk.')
console.log(await chat('tuesday', 'Where do I live?'))
console.log((await memory.getAll({ filters: { userId: 'alice' } })).results)
```

Anthropic credentials: `ant auth login`, or set `ANTHROPIC_API_KEY`. The model that reads conversations is yours to
choose; a smaller one costs less. To record what your agent's tools did, pass them through
`memory.trackTools(tools, scope)`.

## By hand

```ts
const memory = createMemory({ store: new SqliteStore('memory.db'), model })   // model: { complete(system, input, schema) }
const scope = { userId: 'alice', runId: 'conversation-1' }
const filters = { userId: 'alice' }

const { text } = await memory.buildContext(question, { filters: scope })      // a block for your prompt, or ''
await memory.add(turn, scope)                                                 // read in batches of 10
await memory.add(turn, { ...scope, extract: 'now' })                          // "remember this"
await memory.add(note, { ...scope, infer: false })                            // kept word for word, not read
await memory.add(turn, { ...scope, metadata: { source: 'form' }, expirationDate: '2027-06-01' })

await memory.pending({ filters })                                             // waiting for the person
await memory.confirm(id, { filters })                                         // never a tool for the model
await memory.why(id, { filters })                                             // evidence and the messages behind it
await memory.search('invoice', { filters, since: '2026-11-01' })
await memory.delete(id, { filters })                                          // forgotten
await memory.delete(id, { filters, erase: true })                             // and removed for good
await memory.changes({ filters, limit: 20 })                                  // newest changes; undo takes a seq
await memory.neverLearn(['…'], { filters })                                   // a forgotten list from elsewhere
```

What the person states plainly is used at once. Inferences wait, and an ordinary one from their own words is still
used, marked unconfirmed. Sensitive claims (health, religion and the like) wait until confirmed or asked to be
remembered; one that matters for safety is put to the agent as something to ask about.

Two kinds of memory are included whatever is asked. **Safety facts** (`pinned`: an allergy, a medical limit) and
**standing limits** (`limit`: a diet, a disability, a tight budget), at most ten limits. A sensitive limit, like any
sensitive claim, waits until confirmed.

```ts
await memory.forgetMatching('my health', { filters })                         // lists what it would remove
await memory.forgetMatching('my health', { filters, dryRun: false })          // removes it
const { results: [guess] } = await memory.openQuestions({ filters: scope, topic: prompt })   // at most one
if (guess) await memory.answer(guess.id, theirReply, { filters })             // 'yes' | 'no' | 'unclear'
```

A memory can carry conditions the person stated: a project, a place, an activity, a role or an audience. Pass what you
know about the situation (`project`, `context: [{ facet: 'place', name: 'office' }]`). A different project or place
leaves the memory out; activity, role and audience are compared by meaning when there is an embedder; a facet you say
nothing about is kept, with the condition shown.

`forgetMatching` removes memories and the messages they rest on, not every message that touches the topic.

Search matches words in any language and, with an `embedder` (`{ model, minSimilarity, embed(texts) }`), meaning.

## What is not stored

Removed before anything is written: `<private>…</private>` spans, private keys and tokens of well-known formats,
passwords in URLs, payment card numbers, and memory the library itself added to a prompt. Secrets with no fixed
shape are caught only later, when a model reads the conversation. The database is not encrypted.

## MCP (coding agents and desktop apps)

```json
{ "mcpServers": { "memory": {
  "command": "npx", "args": ["-y", "@buildaharness/memory", "mcp"],
  "env": { "MEMORY_USER_ID": "me" } } } }
```

Tools: `memory_search`, `memory_add`, `memory_read`, `memory_why`, `memory_actions`. What the agent saves **waits**
until you approve it:

```bash
npx @buildaharness/memory review --user me
npx @buildaharness/memory confirm <id> --user me
```

An MCP server cannot see the conversation, so on its own it learns only what the agent chooses to save. For Claude
Code, hooks fill that in:

```bash
npx @buildaharness/memory hooks --user me      # prints settings to merge into .claude/settings.json
```

They add what is remembered to each prompt, save what you typed and the reply when it finishes, and record each tool
call. Your words are taken from the session transcript, only from entries marked as typed by a person, so background
reports and scheduled prompts are not mistaken for you; pasted text is left out. The transcript format is not a
published interface: if the mark goes away, nothing is saved as yours.

## Server

```bash
npx @buildaharness/memory token --kind host --user alice      # printed once; only its hash is saved
npx @buildaharness/memory token --kind agent --user alice --agent support-bot
npx @buildaharness/memory serve                               # http://127.0.0.1:8787
curl -X POST localhost:8787/v1/context -H "authorization: Bearer $TOKEN" -d '{"filters":{"userId":"alice"},"query":"dinner"}'
```

Every token names the users it reaches. A **host** token relays the conversation and does what the person does. An
**agent** token, for anything a model drives, is tied to one user and one agent, and what it adds waits. There is no
TLS: keep the server on this machine or put it behind something that has it.

## With mem0

Use mem0 as one more way of searching (**governed**: our records are the truth), or behind our method names with its
own records (**direct**), or move its memories over.

```ts
import { Memory } from 'mem0ai/oss'
import { createMemory, directMemory, fromMem0, mem0Backend } from '@buildaharness/memory'

const mem0 = new Memory({ /* your config */ disableHistory: true })

const governed = createMemory({ store, model, index: mem0Backend(mem0) })   // approved text only goes to mem0
const direct = directMemory(mem0Backend(mem0))                              // approval, why and undo: NotSupported

await governed.importMemories(await fromMem0(mem0, 'alice'), { filters: { userId: 'alice' }, from: 'mem0' })
```

- In governed mode mem0 receives the text of memories in use, nothing else, and what it returns is checked against our
  records. If it is down, writes still succeed and it catches up later (or with `reindex`).
- Keep `disableHistory: true`: otherwise mem0 keeps deleted text, and `delete(..., { erase: true })` says so by
  failing after it has erased our side. Even then, mem0's SQLite files are not overwritten, so the bytes stay in them
  until reused.
- Imported memories are used at once, marked unconfirmed and tagged `metadata.importedFrom`. `confirmImported`,
  `imported` and `removeImported` act on them as a group. On the command line:
  `npx @buildaharness/memory import mem0 --user alice --dry-run`.
- Tested against mem0ai 3.3.1. The hosted service works for import only (its adds return no id to keep), and that path
  has not been run against it. mem0 returns at most 10,000 memories per user here, and says when it may have more.

## In a browser

```ts
import { createMemory } from '@buildaharness/memory'
import { IndexedDbStore } from '@buildaharness/memory/indexeddb'          // npm install dexie
const memory = createMemory({ store: new IndexedDbStore(), model: openaiCompatible({ baseUrl, model }) })
```

The main entry imports nothing from Node. `erase` removes the rows, but the browser decides when their bytes are
overwritten.

## Postgres

```ts
import pg from 'pg'                                                     // npm install pg
import { PostgresStore } from '@buildaharness/memory/postgres'
const memory = createMemory({ store: new PostgresStore(new pg.Pool({ connectionString })), model })
```

The command line takes the same address: `serve --db postgres://…`. Several processes can write at once. Two
differences from SQLite: `erase` removes the rows, but Postgres does not overwrite them, so the bytes remain in its
files, its log and your backups until reused; and word search ranks the 2,000 entries that match most of the query,
newest first. Size has not been measured on Postgres.

## Limitations

- Recall has had one small measurement (`bench/recall.mjs`: one made-up person, 38 questions, a multilingual MiniLM
  embedder). With 440 facts, recall found every fact asked for directly or in another language, against 18% and 33% for
  listing the newest facts, and 80% of those needed only indirectly ("find me a recipe" needing "vegetarian"). That
  figure rests on which facts a model marked as standing limits: Claude Sonnet's marks give 80%, Haiku's 73%, none 53%.
  "Saving for a deposit" was marked by neither, so "recommend a laptop" still misses it.
- The price is more irrelevant notes: about 18 a question with Sonnet's marks, against 9 without. In 8 unrelated
  questions answered by Claude Sonnet they changed no answer.
- Where facts change, memories did better than plain search over the record (`bench/changes.mjs`: 12 changed facts,
  Claude Sonnet, one run): answers from recall never gave an old value as current, and asked about the one change it
  could not settle; answers from search over the messages gave the old city as current and an outdated manager.
- **Set an embedder for real use.** Without one, search matches whole words, with no stemming: "Where do I live?" does
  not match the memory "lives in Gdansk" (the recorded message it came from usually still does). A small memory can
  also recall a note that shares a common word.
- The Claude connector has been tested against a stand-in server, not the live API.
- A smaller model reads conversations less reliably. On Haiku a correction or a move was sometimes missed until the
  instructions and a rule were changed; run `bench/scenarios.mjs` with the model you plan to use.
- Meaning search over 100,000 memories took about 400 ms on a development machine; the other sizes tried stayed
  near 100 ms. Meaning search over the record covers the newest 20,000 entries.
- With SQLite, one process should write to a database at a time. The server or MCP process and the review commands can share a
  file, but writes made at the same moment are not checked against each other.
- `endConversation` reads what has not been read. A conversation read in several pieces is then looked at as a whole
  with one more model call, which can only withdraw what turns out to have been a story, a sample or someone else's.
  It looks at the last 200 entries.
- The [Python client](https://github.com/3IVIS/buildaharness/tree/main/clients/python) for the server, with
  LangChain middleware, is in the repository, not on PyPI.

Limits: recall gives up after one second and returns nothing (`limits.contextTimeoutMs`);
`limits.modelCallsPerDay` caps the calls that read conversations.

## Questions, bugs and licence

Open an issue at [github.com/3IVIS/buildaharness/issues](https://github.com/3IVIS/buildaharness/issues), starting the
title with `memory:`. The source and the measurement scripts named here (`bench/`) are in
[`packages/memory`](https://github.com/3IVIS/buildaharness/tree/main/packages/memory). Apache-2.0.
