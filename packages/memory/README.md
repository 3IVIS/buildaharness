# @buildaharness/memory

Memory for agents. Not published; being built in stages.

**Built so far: the record.** Every message and every action the agent took, in order, per user and conversation.
Extracting memories from it, and searching it, are not built yet; `capabilities()` says what is.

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

Removed before anything is stored: `<private>…</private>` spans, private keys and tokens of well-known formats,
passwords in URLs, payment card numbers, and memory the library itself added to a prompt. Secrets with no fixed
shape are **not** caught yet.

The host passes `userId` and is trusted to pass the right one. A message with an `id` already in its conversation is
not stored twice; without an `id`, pass each message only once.
