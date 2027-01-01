# @buildaharness/memory

Memory for agents. Not published; being built in stages.

**Built so far: the record, search over it, and memories.** Every message and action in order, and claims worked out
from them, each with its evidence and history. Not yet run against a real language model: the model is a port you
supply, and no ready-made connector ships yet.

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
await memory.pending({ filters })                                 // waiting for the person
await memory.confirm(id, { filters })                             // never a tool for the model
await memory.why(id, { filters })                                 // evidence and the messages behind it
await memory.delete(id, { filters })                              // forgotten: not used, found or learned again
```

What the person states plainly is used at once. Inferences wait, and an ordinary one from their own words is still
used, marked unconfirmed. Sensitive claims wait until confirmed or asked to be remembered; one that matters for safety
is put to the agent as something to ask about.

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
