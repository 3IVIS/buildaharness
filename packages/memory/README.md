# @buildaharness/memory

Memory for agents. Not published; being built in stages.

**Built so far: the record, search over it, and memories.** Every message and action in order, and claims worked out
from them, each with its evidence and history. Not yet run against a real language model.

## Quickstart (Vercel AI SDK, Claude)

The package is not published yet, so this works from a checkout of the repository. Node 22.13 or later.

```ts
import { generateText, stepCountIs, wrapLanguageModel } from 'ai'
import { createMemory } from '@buildaharness/memory'
import { SqliteStore } from '@buildaharness/memory/sqlite'
import { anthropic } from '@buildaharness/memory/anthropic'          // or openaiCompatible from '@buildaharness/memory'
import { memoryMiddleware } from '@buildaharness/memory/vercel-ai'

const memory = createMemory({ store: new SqliteStore('memory.db'), model: anthropic({ model: 'claude-opus-5-6' }) })
const scope = { userId: 'alice', runId: 'conversation-1' }            // set by your code, never by the model

const { text } = await generateText({
  model: wrapLanguageModel({ model: yourModel, middleware: memoryMiddleware(memory, scope) }),
  prompt: 'Remember that I live in Gdansk.',
  tools: memory.trackTools(yourTools, scope),                         // records what the agent did
  stopWhen: stepCountIs(5),
})
await memory.endConversation(scope.runId, scope)                      // reads the conversation into memories

await memory.getAll({ filters: { userId: 'alice' } })                 // what is remembered
```

A new conversation (another `runId`) now recalls it. `memory.why(id, …)` shows the message it came from. Anthropic
credentials: `ant auth login`, or set `ANTHROPIC_API_KEY`. The extraction model is yours to choose; a smaller one costs less.

## By hand

```ts
import { createMemory } from '@buildaharness/memory'
import { SqliteStore } from '@buildaharness/memory/sqlite'   // Node 22.13 or later

const memory = createMemory({ store: new SqliteStore('memory.db') })
const scope = { userId: 'alice', agentId: 'support-bot', runId: 'conversation-1' }

await memory.add([{ role: 'user', content: 'Send Acme the invoice' }], scope)
const tools = memory.trackTools(myTools, scope)              // each call is recorded as it ended
await memory.timeline({ filters: scope })                    // messages and actions, in order
await memory.deleteAll({ filters: { userId: 'alice' }, erase: true })
```

## Memories

```ts
const memory = createMemory({ store, model })                    // model: { complete(system, input, schema) }
await memory.add(turn, scope)                                     // read in batches of 10, in the background
await memory.add(turn, { ...scope, extract: 'now' })              // "remember this"
await memory.endConversation('conversation-1', scope)
const filters = { userId: 'alice' }
await memory.pending({ filters })                                 // waiting for the person, a page at a time
await memory.confirm(id, { filters })                             // never a tool for the model
await memory.why(id, { filters })                                 // evidence and the messages behind it
await memory.delete(id, { filters })                              // forgotten: not used, found or learned again
```

What the person states plainly is used at once. Inferences wait, and an ordinary one from their own words is still
used, marked unconfirmed. Sensitive claims wait until confirmed or asked to be remembered; one that matters for safety
is put to the agent as something to ask about.

Word search has no list of common words, so in a small memory a note can match on a word like "a". Set an embedder
where that matters.

## Server

```bash
npm run build -w packages/memory
node packages/memory/dist/server/cli.js token --kind host --user alice      # printed once; only its hash is saved
node packages/memory/dist/server/cli.js token --kind agent --user alice --agent support-bot
node packages/memory/dist/server/cli.js serve                                # http://127.0.0.1:8787
curl -X POST localhost:8787/v1/context -H "authorization: Bearer $TOKEN" -d '{"filters":{"userId":"alice"},"query":"dinner"}'
```

Every token names the users it reaches. A **host** token relays the conversation and does what the person does
(confirm, correct, forget, record actions, export). An **agent** token, for anything a model drives, is tied to one user
and one agent: what it adds is stored as the agent's own words and waits for the person. There is no TLS: keep it on
this machine or put it behind something that has it.

## MCP (coding agents and desktop apps)

```json
{ "mcpServers": { "memory": {
  "command": "node", "args": ["/path/to/packages/memory/dist/server/cli.js", "mcp", "--db", "/path/to/memory.db"],
  "env": { "MEMORY_USER_ID": "me" } } } }
```

Tools: `memory_search`, `memory_add`, `memory_read`, `memory_why`, `memory_actions`. What the agent saves **waits**:
it is not used in other conversations until you approve it.

```bash
node packages/memory/dist/server/cli.js review --user me --db memory.db     # what is waiting
node packages/memory/dist/server/cli.js confirm <id> --user me --db memory.db
```

An MCP server cannot see the conversation, so on its own it learns only what the agent chooses to save. Hook scripts
that feed it the real transcript are not written yet.

## Limits and size

Recall gives up after one second and returns nothing (`limits.contextTimeoutMs`). `limits.modelCallsPerDay` caps the
extraction calls per user; over it, messages are kept and read later. `memory.usage({ filters })` counts today's.
`node bench/size.mjs` measures recall and adding as a user's memory grows.

## Search

```ts
const { text } = await memory.buildContext(question, { filters: scope })   // a block for the prompt, or ''
const { results } = await memory.search('invoice', { filters: { userId: 'alice' }, since: '2026-11-01' })
```

Search matches words (any language, no stemming) and, with an `embedder`, meaning; the two are merged by rank. Set the
embedder's `minSimilarity`, or meaning search returns its nearest entries however unrelated. `filters.runId` limits
`search` to that conversation, while `buildContext` treats it as the current one and leaves it out. Meaning search
compares with every vector of the user; how far that scales has not been measured.

Removed before anything is stored: `<private>…</private>` spans, private keys and tokens of well-known formats,
passwords in URLs, payment card numbers, and memory the library itself added to a prompt. Secrets with no fixed
shape are **not** caught yet.

The host passes `userId` and is trusted to pass the right one. A message with an `id` already in its conversation is
not stored twice; without an `id`, pass each message only once.
