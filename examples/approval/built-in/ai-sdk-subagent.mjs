// AI SDK 7: the approval policy is on the parent, the risky tool is in a subagent. No API key, no real model.
import { generateText, isStepCount, tool } from 'ai'
import { MockLanguageModelV4 } from 'ai/test'
import { z } from 'zod'

const usage = { inputTokens: { total: 1 }, outputTokens: { total: 1 } }
const callsOnce = (toolName) =>
  new MockLanguageModelV4({
    doGenerate: async ({ prompt }) =>
      prompt.at(-1).role === 'user'
        ? { content: [{ type: 'tool-call', toolCallId: `call-${toolName}`, toolName, input: '{}' }], finishReason: { unified: 'tool-calls' }, usage, warnings: [] }
        : { content: [{ type: 'text', text: 'Done.' }], finishReason: { unified: 'stop' }, usage, warnings: [] },
  })

async function refundsMade(checkInsideTool) {
  let refunds = 0
  const shownToAPerson = new Set() // kept on the server; filled where the request is shown
  const refund = tool({
    description: 'Refund the order',
    inputSchema: z.object({}),
    execute: async (_input, { toolCallId }) => {
      if (checkInsideTool && !shownToAPerson.delete(toolCallId)) return 'Refused: no person was asked about this call.'
      refunds++
      return 'Refunded.'
    },
  })
  const delegate = tool({
    description: 'Hand over to the refunds agent',
    inputSchema: z.object({}),
    execute: async () => (await generateText({ model: callsOnce('refund'), prompt: 'Refund it', tools: { refund }, stopWhen: isStepCount(3) })).text,
  })
  await generateText({ model: callsOnce('delegate'), prompt: 'Refund it', tools: { delegate, refund }, toolApproval: { refund: 'user-approval' }, stopWhen: isStepCount(3) })
  return refunds
}

console.log('AI SDK, subagent: policy on the parent only; refunds made without asking =', await refundsMade(false))
console.log('AI SDK, subagent: the tool itself checks that a person was asked; refunds made =', await refundsMade(true))
