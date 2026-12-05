import { describe, expect, it } from 'vitest'
import { recoveryIterationBudget, remainingIterations, resumeFlatToolLoop, resumeLoopMessages, runFlatToolLoop, startLoopMessages, toolOutcomeRecord, toolsFromGroups } from './tool-loop'

describe('tool_loop wrappers', () => {
  it('lists the tools of the configured groups in order', () => {
    expect(toolsFromGroups([[true, ['a', 'b']], [false, ['c']], [true, ['d']]])).toEqual(['a', 'b', 'd'])
  })
  it('starts with the system prompt, the transcript and the user message', () => {
    expect(startLoopMessages('s', [{ role: 'user', content: 't' }], 'u').map((m) => m.role + ':' + m.content)).toEqual(['system:s', 'user:t', 'user:u'])
  })
  it('keeps the budget arithmetic: at least one step left, a fixed headroom with a floor', () => {
    expect(remainingIterations(15, 4)).toBe(11)
    expect(remainingIterations(15, 40)).toBe(1)
    expect(recoveryIterationBudget(15, 4)).toBe(11)
    expect(recoveryIterationBudget(6, 4)).toBe(3)
  })
  it('runs a flat loop over the built messages and hands them to persist', async () => {
    const seen: unknown[] = []
    const out = await runFlatToolLoop({
      systemPrompt: 's', transcript: [], userMessage: 'u', maxSteps: 7,
      iterate: async (messages, max) => { seen.push(messages.length, max); return { result: { kind: 'escalated', reason: 'r' }, iterationsUsed: 2, sources: [] } },
      persist: async (o) => o.iterationsUsed + o.messages.length,
    })
    expect(seen).toEqual([2, 7])
    expect(out).toBe(4)
  })
  it('resumes with the call result folded in, the remaining budget, and the iterations added up', async () => {
    const toolCall = { id: 'c1', name: 'write_file', input: {} }
    const state = { messages: [{ role: 'system' as const, content: 's' }], iterationsUsed: 5, assistantContent: 'a', toolCall }
    expect(resumeLoopMessages(state, 'done').map((m) => m.role)).toEqual(['system', 'assistant', 'tool'])
    let budget = 0
    const used = await resumeFlatToolLoop({
      state, toolResultText: 'done', maxSteps: 8,
      iterate: async (_m, max) => { budget = max; return { result: { kind: 'escalated', reason: 'r' }, iterationsUsed: 2, sources: [] } },
      persist: async (o) => o.iterationsUsed,
    })
    expect([budget, used]).toEqual([3, 7])
  })
  it('records an outcome with a summary that never carries the whole text', () => {
    const call = { name: 'read_file', input: { path: 'a' } }
    expect(toolOutcomeRecord(call, { ok: true, text: 'x' }).summary).toBe('read_file succeeded')
    expect(toolOutcomeRecord(call, { ok: true, negative: true, text: 'x'.repeat(300) }).summary).toBe(`read_file found nothing: ${'x'.repeat(200)}`)
    expect(toolOutcomeRecord(call, { ok: false, text: 'boom' })).toEqual({ toolName: 'read_file', ok: false, negative: undefined, callKey: 'read_file:{"path":"a"}', summary: 'read_file failed: boom' })
  })
})
