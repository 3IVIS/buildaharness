// Runs the catch-up flow in place of runCatchUp's own loop, with the same inputs and result. It takes the same
// text-in, text-out TriageModel and passes no model client back out, so email/ may call it.
import { createExecutionContext, FlowRuntime, type ILLMClient, type NodeHost } from '@buildaharness/runtime'
import { createNodeHost } from '@buildaharness/nodes'
import { needsResponse, threadsToReview, type CatchUpDeps, type CatchUpResult } from '../email/catch-up.js'
import flow from './catch-up.flow.json'
import { mailReviewNodes } from './nodes.js'

const BATCH = 20

type Batch = { ids: string[]; text: string; threads: number }

export async function runCatchUpFlow(deps: CatchUpDeps): Promise<CatchUpResult> {
  const now = deps.now ?? (() => new Date().toISOString())
  // as the loop it replaces: the window is fixed before anything is reviewed
  const threads = await threadsToReview(deps)

  const model: ILLMClient = {
    async *callChat() {
      throw new Error('the mail review asks for whole answers only')
    },
    callChatSync: async (messages) => deps.model(messages[0]!.content as string, messages[1]!.content as string),
    callChatStructured: async () => {
      throw new Error('the mail review uses no tools')
    },
  }
  const nodes = createNodeHost(mailReviewNodes, {
    ports: { model, mail: { account: deps.account, cache: deps.cache, store: deps.store }, clock: { now: () => Date.parse(now()) } },
  })

  // What the flow does not say: progress counted in threads, a stop that lets the batch under way finish, and the same
  // treatment of failures as before (a failed call leaves its threads unreviewed; a failed write fails the run).
  let batches: Batch[] = []
  let total = 0
  let done = 0
  let reviewed = 0
  let failedCalls = 0
  let stopped = false
  let writeError: unknown
  const settle = (batch: Batch | undefined) => {
    done += batch?.threads ?? 0
    deps.onProgress?.({ done: Math.min(total, done), total })
  }
  const watched: NodeHost = {
    ...nodes,
    async run(call) {
      if (call.nodeId === 'mail.triage') {
        const batch = batches.find((b) => b.text === call.input['text'])
        if (stopped || writeError || deps.shouldStop?.()) {
          stopped = true
          throw new Error('stopped')
        }
        // a failed call and an answer with nothing usable both come back as an error from the node
        return nodes.run(call).catch((error: unknown) => {
          failedCalls++
          settle(batch)
          throw error
        })
      }
      const output = await nodes.run(call).catch((error: unknown) => {
        writeError ??= error
        throw error
      })
      if (call.nodeId === 'mail.review-select') {
        batches = output['batches'] as Batch[]
        const unsent = output['unsent'] as number[]
        total = [...unsent, ...batches.map((b) => b.threads)].reduce((sum, n) => sum + n, 0)
        for (const threads of unsent) settle({ ids: [], text: '', threads })
      } else if (call.nodeId === 'mail.review-record') {
        reviewed += (output['written'] as string[]).length
        const ids = (call.input['ids'] as string[])[0]
        settle(batches.find((b) => b.ids[0] === ids))
      }
      return output
    },
  }

  const spec = {
    ...flow,
    nodes: flow.nodes.map((node) => (node.type === 'map_nodes' ? { ...node, concurrency: Math.min(32, Math.max(1, deps.concurrency ?? 1)) } : node)),
  }
  await new FlowRuntime().execute(
    spec,
    { batchSize: Math.max(1, deps.batchSize ?? BATCH), ...(deps.since ? { since: deps.since } : {}) },
    createExecutionContext({ llmClient: model, nodes: watched }),
  )
  if (writeError) throw writeError

  return { status: stopped ? 'interrupted' : 'complete', inWindow: threads.length, reviewed, ...(await needsResponse(threads, deps.store)), failedCalls }
}
