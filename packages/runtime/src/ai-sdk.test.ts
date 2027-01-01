import { generateText, isStepCount, streamText, tool, wrapLanguageModel, type ModelMessage } from 'ai'
import { convertArrayToReadableStream, MockLanguageModelV4 } from 'ai/test'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { createToolApprovals, spendCap } from './ai-sdk'
import { createApprovals, memoryStore } from './approval'
import { createCapMeter, createMemorySettingsStore } from './index'

const usage = {
  inputTokens: { total: 1000, noCache: 1000, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 100, text: 100, reasoning: 0 },
}
const inputSchema = z.object({ amount: z.number() })

/** Asks for one refund after a user message, and ends after anything else. */
function refundModel(toolCallId = 'call-1') {
  return new MockLanguageModelV4({
    doGenerate: async ({ prompt }) =>
      prompt.at(-1)?.role === 'user'
        ? { content: [{ type: 'tool-call', toolCallId, toolName: 'refund', input: '{"amount":10}' }], finishReason: { unified: 'tool-calls', raw: undefined }, usage, warnings: [] }
        : { content: [{ type: 'text', text: 'Done.' }], finishReason: { unified: 'stop', raw: undefined }, usage, warnings: [] },
  })
}

function setup() {
  const order = { refunded: 0 }
  const approvals = createApprovals({
    store: memoryStore(),
    kinds: {
      refund: {
        parse: (raw: unknown) => inputSchema.parse(raw),
        preview: async ({ amount }: { amount: number }) => ({ shown: { summary: `Refund ${amount}`, reversible: false }, basis: { ...order } }),
        apply: async ({ amount }: { amount: number }) => ({ refunded: (order.refunded += amount) }),
      },
    },
  })
  const gate = createToolApprovals(approvals, { refund: 'refund' })
  const tools = { refund: tool({ description: 'Refund', inputSchema, execute: gate.execute('refund') }) }
  const ask = (messages: ModelMessage[]) => generateText({ model: refundModel(), messages, tools, toolApproval: gate.toolApproval, stopWhen: isStepCount(3) })
  const question: ModelMessage[] = [{ role: 'user', content: 'Refund 10' }]
  async function start() {
    const result = await ask(question)
    const [call] = await gate.hold(result.content)
    return { result, call: call!, messages: [...question, ...result.responseMessages] }
  }
  return { order, approvals, gate, tools, ask, start }
}

describe('createToolApprovals', () => {
  it('holds the call, applies it once after a yes, and refuses a replay', async () => {
    const { order, gate, ask, start } = setup()
    const { call, messages } = await start()
    expect(call.pending.shown.summary).toBe('Refund 10')
    expect(order.refunded).toBe(0)
    const answered: ModelMessage[] = [...messages, { role: 'tool', content: [await gate.respond(call, true)] }]
    await ask(answered)
    expect(order.refunded).toBe(10)
    await ask(answered)
    expect(order.refunded).toBe(10)
  })

  it('refuses when the state changed between the question and the yes', async () => {
    const { order, gate, ask, start } = setup()
    const { call, messages } = await start()
    order.refunded = 85
    const result = await ask([...messages, { role: 'tool', content: [await gate.respond(call, true)] }])
    expect(order.refunded).toBe(85)
    expect(JSON.stringify(result.responseMessages)).toContain('changed')
  })

  it('drops the held action on a no', async () => {
    const { order, approvals, gate, ask, start } = setup()
    const { call, messages } = await start()
    await ask([...messages, { role: 'tool', content: [await gate.respond(call, false, 'not now')] }])
    expect(order.refunded).toBe(0)
    expect(await approvals.list()).toEqual([])
  })

  it('refuses an approval that was never held, as after a restart', async () => {
    const { order, tools, gate } = setup()
    const result = await generateText({ model: refundModel(), prompt: 'Refund 10', tools, toolApproval: gate.toolApproval })
    const request = result.content.find((part) => part.type === 'tool-approval-request')!
    await generateText({
      model: refundModel(), tools, toolApproval: gate.toolApproval,
      messages: [{ role: 'user', content: 'Refund 10' }, ...result.responseMessages,
        { role: 'tool', content: [{ type: 'tool-approval-response', approvalId: request.approvalId, approved: true }] }],
    })
    expect(order.refunded).toBe(0)
  })

  it('does not run inside a subagent that was given no approval policy', async () => {
    const { order, tools } = setup()
    await generateText({ model: refundModel(), prompt: 'Refund 10', tools, stopWhen: isStepCount(3) })
    expect(order.refunded).toBe(0)
  })

  it('keeps the preview the person saw when the same request is read twice', async () => {
    const { order, approvals, gate, ask, start } = setup()
    const { result, call, messages } = await start()
    order.refunded = 85
    const [again] = await gate.hold(result.content)
    expect(again!.pending.id).toBe(call.pending.id)
    expect(await approvals.list()).toHaveLength(1)
    await ask([...messages, { role: 'tool', content: [await gate.respond(call, true)] }])
    expect(order.refunded).toBe(85)
  })

  it('answers no for a request another one has replaced', async () => {
    const { gate } = setup()
    const part = (approvalId: string, amount: number) => ({ type: 'tool-approval-request', approvalId, toolCall: { toolCallId: 'call-1', toolName: 'refund', input: { amount } } })
    const [first] = await gate.hold([part('a', 10)])
    await gate.hold([part('b', 900)])
    expect(await gate.respond(first!, true)).toMatchObject({ approvalId: 'a', approved: false })
  })

  it('ignores automatic decisions and tools it does not govern', async () => {
    const { gate } = setup()
    const toolCall = { toolCallId: 'x', toolName: 'toString', input: {} }
    expect(await gate.hold([
      { type: 'text' },
      { type: 'tool-approval-request', approvalId: 'a', toolCall } as { type: string },
      { type: 'tool-approval-request', approvalId: 'b', isAutomatic: true, toolCall: { ...toolCall, toolName: 'refund', input: { amount: 1 } } } as { type: string },
    ])).toEqual([])
  })
})

async function createSpendCapFixture() {
  const model = 'claude-sonnet-5-6'
  return { model, meter: await createCapMeter(createMemorySettingsStore(), { backend: 'anthropic', model }) }
}

describe('spendCap', () => {
  it('counts a call and starts none once the cap is reached', async () => {
    const { meter, model: name } = await createSpendCapFixture()
    let cap = 1
    const inner = refundModel()
    const model = wrapLanguageModel({ model: inner, middleware: spendCap({ meter, getCapUsd: () => cap, model: name }) })
    await generateText({ model, prompt: 'hello' })
    expect(meter.spentUsd()).toBeGreaterThan(0)
    cap = meter.spentUsd()
    await expect(generateText({ model, prompt: 'hello' })).rejects.toThrow()
    expect(inner.doGenerateCalls).toHaveLength(1)
  })

  it('does the same for a stream', async () => {
    const { meter, model: name } = await createSpendCapFixture()
    let cap = 1
    const inner = new MockLanguageModelV4({
      doStream: async () => ({
        stream: convertArrayToReadableStream([
          { type: 'stream-start', warnings: [] },
          { type: 'text-start', id: '1' }, { type: 'text-delta', id: '1', delta: 'hi' }, { type: 'text-end', id: '1' },
          { type: 'finish', finishReason: { unified: 'stop', raw: undefined }, usage },
        ]),
      }),
    })
    const model = wrapLanguageModel({ model: inner, middleware: spendCap({ meter, getCapUsd: () => cap, model: name }) })
    expect(await streamText({ model, prompt: 'hello' }).text).toBe('hi')
    expect(meter.spentUsd()).toBeGreaterThan(0)
    cap = meter.spentUsd()
    const errors: unknown[] = []
    await streamText({ model, prompt: 'hello', onError: ({ error }) => { errors.push(error) } }).consumeStream()
    expect(errors).toHaveLength(1)
    expect(inner.doStreamCalls).toHaveLength(1)
  })
})
