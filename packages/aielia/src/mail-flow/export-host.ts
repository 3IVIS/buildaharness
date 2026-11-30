// What `buildaharness-node-service --registry` needs to run an exported catch-up: the mail nodes, and a mailbox for
// them. Only the synthetic mailbox so far (P9); a real one needs a surface's account, cache and records.
import { FlowRuntime, createExecutionContext, type ILLMClient } from '@buildaharness/runtime'
import { buildManifest, createNodeHost } from '@buildaharness/nodes'
import { InMemoryEmailCache } from '../email/cache.js'
import { FakeEmailProvider } from '../email/fake-provider.js'
import { syncAccount } from '../email/sync.js'
import { generateSyntheticMailbox } from '../email/synthetic-mailbox.js'
import { InMemoryTriageStore } from '../email/triage.js'
import flow from './catch-up.flow.json'
import { mailReviewNodes } from './nodes.js'

const provider = new FakeEmailProvider(generateSyntheticMailbox())
const cache = new InMemoryEmailCache()
await syncAccount(provider, cache)

export const registry = mailReviewNodes
export const manifest = buildManifest(mailReviewNodes)
export const ports = { mail: { account: provider.account, cache, store: new InMemoryTriageStore() }, clock: { now: () => Date.now() } }

/** The same flow in the buildaharness runtime, for comparing an export with it. */
export async function runHere(inputs: Record<string, unknown>, ask: (system: string, user: string) => Promise<string>) {
  const model: ILLMClient = {
    async *callChat() {
      throw new Error('whole answers only')
    },
    callChatSync: (messages) => ask(messages[0]!.content as string, messages[1]!.content as string),
    callChatStructured: async () => {
      throw new Error('no tools')
    },
  }
  const nodes = createNodeHost(mailReviewNodes, { ports: { ...ports, model, mail: { ...ports.mail, store: new InMemoryTriageStore() } } })
  const run = await new FlowRuntime().execute(flow, inputs, createExecutionContext({ llmClient: model, nodes }))
  return run
}
