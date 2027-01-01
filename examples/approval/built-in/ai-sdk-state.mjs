// AI SDK 7, signed approvals on: the order changes between the question and the yes. No API key, no real model.
import { generateText, isStepCount, tool } from 'ai'
import { MockLanguageModelV4 } from 'ai/test'
import { z } from 'zod'

const order = { refunded: 0 }
const usage = { inputTokens: { total: 1 }, outputTokens: { total: 1 } }
const model = new MockLanguageModelV4({
  doGenerate: async ({ prompt }) =>
    prompt.at(-1).role === 'user'
      ? { content: [{ type: 'tool-call', toolCallId: 'call-1', toolName: 'refund', input: '{"amount":10}' }], finishReason: { unified: 'tool-calls' }, usage, warnings: [] }
      : { content: [{ type: 'text', text: 'Done.' }], finishReason: { unified: 'stop' }, usage, warnings: [] },
})
const tools = {
  refund: tool({
    description: 'Refund the order',
    inputSchema: z.object({ amount: z.number() }),
    execute: async ({ amount }) => ({ refunded: (order.refunded += amount) }),
  }),
}
const run = (messages) =>
  generateText({ model, messages, tools, toolApproval: { refund: 'user-approval' }, experimental_toolApprovalSecret: 'a-test-secret-of-at-least-32-bytes!!', stopWhen: isStepCount(3) })

const messages = [{ role: 'user', content: 'Refund 10' }]
const first = await run(messages)
const { approvalId } = first.content.find((part) => part.type === 'tool-approval-request')
console.log('AI SDK, state: asked when refunded =', order.refunded)
order.refunded = 85 // refunded elsewhere while the person decides
await run([...messages, ...first.responseMessages, { role: 'tool', content: [{ type: 'tool-approval-response', approvalId, approved: true }] }])
console.log('AI SDK, state: 85 was refunded elsewhere, then approved; refunded =', order.refunded)
