// What `buildaharness-node-service --registry` needs to run the exported example: its nodes, and documents for them.
import { FlowRuntime, createExecutionContext, type ILLMClient } from '@buildaharness/runtime'
import { buildManifest, createNodeHost } from '@buildaharness/nodes'
import { reviewNodes, type DocumentsPort } from './nodes.js'
import flow from './flow.json'

const documents = () =>
  Array.from({ length: 10 }, (_, i) => ({ id: `doc-${i + 1}`, text: `Document number ${i + 1}: please check the figures in section ${i + 1}.` }))
const store = (): DocumentsPort => ({ documents: documents(), judged: new Map() })

export const registry = reviewNodes
export const manifest = buildManifest(reviewNodes)
export const ports = { documents: store() }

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
  const nodes = createNodeHost(reviewNodes, { ports: { model, documents: store() } })
  return new FlowRuntime().execute(flow, inputs, createExecutionContext({ llmClient: model, nodes }))
}
