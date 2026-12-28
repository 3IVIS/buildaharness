// Vercel AI SDK 7 + buildaharness: approval bound to what was shown, and a spending cap.
// The model is the SDK's own MockLanguageModelV4: no API key, no real call.
import { generateText, isStepCount, tool, wrapLanguageModel } from 'ai'
import { MockLanguageModelV4 } from 'ai/test'
import { createCapMeter, createMemorySettingsStore } from '@buildaharness/runtime'
import { createApprovals, memoryStore } from '@buildaharness/runtime/approval'
import { z } from 'zod'

// ---- outside state ----
const orders = new Map([['o1', { total: 40, refunded: 0 }], ['o2', { total: 90, refunded: 0 }]])

// ---- approval ----
const approvals = createApprovals({
  store: memoryStore(),
  kinds: {
    refund: {
      parse: (raw) => z.object({ orderId: z.string(), amount: z.number().positive() }).parse(raw),
      preview: async ({ orderId, amount }) => {
        const order = orders.get(orderId)
        if (!order) throw new Error(`no order ${orderId}`)
        return {
          shown: { summary: `Refund ${amount} on ${orderId} (already refunded: ${order.refunded})`, reversible: false },
          basis: { order }, // the fingerprint covers kind, payload and basis, not the summary
        }
      },
      apply: async ({ orderId, amount }) => {
        orders.get(orderId).refunded += amount
        return { refunded: amount }
      },
    },
  },
})

/** toolCallId -> what the person was shown. Server side only, never in the model's messages. */
const held = new Map()

const tools = {
  refund: tool({
    description: 'Refund an order',
    inputSchema: z.object({ orderId: z.string(), amount: z.number() }),
    execute: async (_input, { toolCallId }) => {
      const h = held.get(toolCallId)
      if (!h) return { status: 'refused', reason: 'nothing was shown for this call' }
      const r = await approvals.approve(h.id, h.fingerprint)
      return r.status === 'applied' ? r : { status: r.status, reason: r.reason ?? r.error }
    },
  }),
}

// Just ask the SDK to pause. Do NOT stage here: the SDK calls a toolApproval function again when the answer
// comes back, and after a restart that would stage (and then approve) against a state nobody was shown.
const toolApproval = { refund: 'user-approval' }

// ---- spending cap, as model middleware ----
const pricing = { backend: 'anthropic', model: 'claude-sonnet-5-6' } // price used for the estimate
const meter = await createCapMeter(createMemorySettingsStore(), pricing)
let capUsd = 1
const spendCap = {
  specificationVersion: 'v4',
  wrapGenerate: async ({ doGenerate }) => {
    meter.assertWithinCap(capUsd, pricing.model) // throws before the call is made
    const result = await doGenerate()
    await meter.record(
      { inputTokens: result.usage.inputTokens.total ?? 0, outputTokens: result.usage.outputTokens.total ?? 0 },
      'agent',
      pricing.model,
    )
    return result
  },
}

// ---- mock model: asks for a refund, then answers in text ----
const usage = { inputTokens: { total: 1000 }, outputTokens: { total: 100 } }
let calls = 0
const mockModel = new MockLanguageModelV4({
  doGenerate: async ({ prompt }) => {
    calls++
    const last = prompt.at(-1)
    if (last.role === 'user') {
      const orderId = last.content[0].text.match(/o\d/)[0]
      return {
        content: [{ type: 'tool-call', toolCallId: `call-${calls}`, toolName: 'refund', input: JSON.stringify({ orderId, amount: 10 }) }],
        finishReason: { unified: 'tool-calls' }, usage, warnings: [],
      }
    }
    return { content: [{ type: 'text', text: 'Done.' }], finishReason: { unified: 'stop' }, usage, warnings: [] }
  },
})
const model = wrapLanguageModel({ model: mockModel, middleware: spendCap })

// ---- the agent, as you already have it ----
const agent = (messages) => generateText({ model, messages, tools, toolApproval, stopWhen: isStepCount(5) })

async function propose(text) {
  const messages = [{ role: 'user', content: text }]
  const result = await agent(messages)
  const request = result.content.find((part) => part.type === 'tool-approval-request')
  // Stage here, at the moment you show it. This is the only place that stages.
  const { toolCallId, input } = request.toolCall
  const p = await approvals.stage('refund', input)
  held.set(toolCallId, { id: p.id, fingerprint: p.fingerprint, summary: p.shown.summary })
  return { messages: [...messages, ...result.responseMessages], request }
}
async function answer({ messages, request }, approved) {
  // On a no, execute never runs, so drop the staged action yourself.
  const h = held.get(request.toolCall.toolCallId)
  if (!approved && h) await approvals.reject(h.id)
  const reply = { type: 'tool-approval-response', approvalId: request.approvalId, approved }
  const result = await agent([...messages, { role: 'tool', content: [reply] }])
  const outputs = result.responseMessages.flatMap((m) => (m.role === 'tool' ? m.content : []))
  return outputs.find((part) => part.type === 'tool-result')?.output.value
}

console.log('1. Action held')
const a = await propose('Refund 10 on o1')
console.log('   shown:', held.get(a.request.toolCall.toolCallId).summary)
console.log('   refunded so far:', orders.get('o1').refunded)

console.log('2. Approval applies it once')
console.log('   result:', (await answer(a, true)).status, '| refunded:', orders.get('o1').refunded)
console.log('   same approval replayed:', (await answer(a, true)).reason, '| refunded:', orders.get('o1').refunded)

console.log('3. A changed state is refused')
const b = await propose('Refund 10 on o2')
console.log('   shown:', held.get(b.request.toolCall.toolCallId).summary)
orders.get('o2').refunded = 85 // another channel refunded it in the meantime
console.log('   meanwhile refunded elsewhere: 85')
const refused = await answer(b, true)
console.log('   result:', refused.status, refused.reason, '| refunded:', orders.get('o2').refunded)

console.log('4. Spending cap')
console.log(`   spent about $${meter.spentUsd().toFixed(4)} in ${calls} mock calls`)
capUsd = meter.spentUsd() // no room left
const before = calls
try {
  await agent([{ role: 'user', content: 'Refund 10 on o1' }])
} catch (e) {
  console.log('   refused:', e.name, '| model calls made:', calls - before)
}
