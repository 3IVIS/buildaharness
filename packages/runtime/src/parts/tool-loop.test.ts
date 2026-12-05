import { describe, it, expect } from 'vitest'
import type { ChatMessage, ILLMClient, LLMStructuredResponse } from '../llm-client'
import { stepToolLoop, runToolIterations, persistPausedLoop, looksLikeUnparsedToolCall, fallbackFinalReply, type ToolLoopStepPorts, type PausedResult } from './tool-loop'

function llm(steps: LLMStructuredResponse[], stream: string[] = ['']): ILLMClient {
  let i = 0
  return {
    async *callChat() { for (const c of stream) yield c },
    async callChatSync() { return '' },
    async callChatStructured() { return steps[i++] ?? { content: 'script exhausted' } },
  } as ILLMClient
}

function ports(model: ILLMClient, over: Partial<ToolLoopStepPorts<string, PausedResult>> = {}) {
  const log: string[] = []
  const p: ToolLoopStepPorts<string, PausedResult> = {
    llm: model,
    tools: [{ name: 'read', description: '', inputSchema: { type: 'object', properties: {} } } as never],
    callOptions: {},
    streamOptions: {},
    userMessage: 'do it',
    sources: [],
    isDeclared: (n) => n === 'read',
    gate: () => ({ decision: 'allow', reason: '' }),
    execute: async (c) => `ran ${c.name}`,
    hooks: {
      step: (t) => log.push(`step ${t}`),
      denied: (t, _i, r) => log.push(`denied ${t}: ${r}`),
      succeeded: (c) => log.push(`ok ${c.name}`),
      failed: (c, _e, t) => log.push(`failed ${c.name}: ${t}`),
      refused: (c) => log.push(`refused ${c.name}`),
      stagingRejected: (c) => log.push(`rejected ${c.name}`),
      outcome: (o) => log.push(`outcome ${o.call.name} ok=${o.ok}`),
      note: (c) => log.push(`note ${c}`),
    },
    ...over,
  }
  return { p, log }
}

const call = (id: string, name: string) => ({ id, name, input: {} })

describe('tool loop part', () => {
  it('a plain reply is final', async () => {
    const { p } = ports(llm([{ content: 'hi' }]))
    expect(await stepToolLoop([], false, p)).toEqual({ done: true, result: { kind: 'final', content: 'hi', sources: [] } })
  })

  it('runs a call, records it, and asks again', async () => {
    const { p, log } = ports(llm([{ content: '', toolCalls: [call('1', 'read')] }]))
    const messages: ChatMessage[] = []
    expect(await stepToolLoop(messages, false, p)).toEqual({ done: false, dispatchedAnyToolCall: true })
    expect(log).toEqual(['step read', 'ok read', 'outcome read ok=true'])
    expect(messages.map((m) => m.role)).toEqual(['assistant', 'tool'])
  })

  it('a refusing gate puts the reason in the result and runs nothing', async () => {
    const { p, log } = ports(llm([{ content: '', toolCalls: [call('1', 'read')] }]), { gate: () => ({ decision: 'deny', reason: 'no' }) })
    const messages: ChatMessage[] = []
    await stepToolLoop(messages, false, p)
    expect(messages[1].content).toBe('Denied by tool policy: no')
    expect(log).toEqual(['step read', 'denied read: no', 'refused read'])
  })

  it('require_approval escalates', async () => {
    const { p } = ports(llm([{ content: '', toolCalls: [call('1', 'read')] }]), { gate: () => ({ decision: 'require_approval', reason: 'ask' }) })
    expect(await stepToolLoop([], false, p)).toEqual({ done: true, result: { kind: 'escalated', reason: 'ask' } })
  })

  it('a made-up name is an error result, not a gate question', async () => {
    let asked = false
    const { p, log } = ports(llm([{ content: '', toolCalls: [call('1', 'teleport')] }]), { gate: () => { asked = true; return { decision: 'allow', reason: '' } } })
    await stepToolLoop([], false, p)
    expect(asked).toBe(false)
    expect(log).toContain('failed teleport: Error: Unknown tool: teleport')
  })

  it('a rejected staging call gives every call a result', async () => {
    const calls = [call('1', 'write'), call('2', 'read')]
    const { p } = ports(llm([{ content: '', toolCalls: calls }]), { stage: async () => ({ kind: 'rejected', call: calls[0], error: new Error('outside') }) })
    const messages: ChatMessage[] = []
    expect(await stepToolLoop(messages, false, p)).toEqual({ done: false, dispatchedAnyToolCall: true })
    expect(messages.filter((m) => m.role === 'tool').map((m) => m.content)).toEqual(['Error: outside', expect.stringMatching(/^Not executed/)])
  })

  it('a second empty reply ends in the fallback; leaked syntax is never final', async () => {
    const m: ChatMessage[] = []
    const { p } = ports(llm([{ content: '' }, { content: '' }]))
    const first = await stepToolLoop(m, false, p)
    expect(first).toEqual({ done: false, dispatchedAnyToolCall: false })
    const out = await runToolIterations({ messages: m, maxIterations: 1, sources: [], llm: p.llm, summaryOptions: {}, summarizeWhenOutOfSteps: false, step: (d) => stepToolLoop(m, d, p) })
    expect(out.result).toMatchObject({ kind: 'final', content: fallbackFinalReply(undefined) })
    expect(looksLikeUnparsedToolCall('<tool_call>x')).toBe(true)
    expect(looksLikeUnparsedToolCall('plain')).toBe(false)
  })

  it('persists a pause that has a resume handle and strips it', async () => {
    const saved: Record<string, unknown> = {}
    const paused = { kind: 'needs_approval' as const, pendingActionId: 'p1', reason: 'r', resume: { n: 1 } }
    const out = await persistPausedLoop(paused, { store: { set: async (k, v) => { saved[k] = v } }, key: (id) => `loop-pending:${id}`, state: (r) => ({ r }) })
    expect(out).toEqual({ kind: 'needs_approval', pendingActionId: 'p1', reason: 'r' })
    expect(saved).toEqual({ 'loop-pending:p1': { r: { n: 1 } } })
  })
})
