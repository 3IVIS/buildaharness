import { describe, it, expect } from 'vitest'
import type { ChatMessage, ILLMClient } from '../llm-client'
import { proposeNextSteps, proposeTurnNextSteps, classifySuggestionPromotion, suggestionLanguage, summarizeConversation, summarizeGoalGraph, summarizeSteps, buildNextStepContext, type NextStepThread } from './goal-next-step'

function client(answer: string | 'throw') {
  const calls: ChatMessage[][] = []
  const llm = {
    async *callChat() { yield '' },
    async callChatSync() { return '' },
    async callChatStructured(messages: ChatMessage[]) { calls.push(messages); if (answer === 'throw') throw new Error('down'); return { content: answer } },
  }
  return { llm: llm as unknown as ILLMClient, calls }
}
const THREAD: NextStepThread = { id: 't1', status: 'DONE', successCriteria: 'Login works', rationale: 'asked', tasks: [{ description: 'form' }] }
const S = (o: Record<string, unknown> = {}) => ({ description: 'add tests', confidence: 'high', rationale: 'r', ...o })

describe('proposeNextSteps', () => {
  it('maps confidence to promotion, caps at three, mints ids and time from the deps', async () => {
    const { llm } = client(JSON.stringify({ suggestions: [S(), S({ confidence: 'medium' }), S({ confidence: 'low' }), S()] }))
    let n = 0
    const out = await proposeNextSteps(THREAD, llm, true, undefined, undefined, undefined, { now: () => 'T', mintId: () => `i${++n}` })
    expect(out.map((o) => [o.id, o.promotion, o.createdAt, o.goalThreadId])).toEqual([['i1', 'auto', 'T', 't1'], ['i2', 'pending_confirm', 'T', 't1'], ['i3', 'session_only', 'T', 't1']])
  })
  it('makes no call when off or not DONE, and is empty on failure', async () => {
    const { llm, calls } = client(JSON.stringify({ suggestions: [S()] }))
    expect(await proposeNextSteps(THREAD, llm, false)).toEqual([])
    expect(await proposeNextSteps({ ...THREAD, status: 'ACTIVE' }, llm, true)).toEqual([])
    expect(calls).toHaveLength(0)
    expect(await proposeNextSteps(THREAD, client('throw').llm, true)).toEqual([])
    expect(await proposeNextSteps(THREAD, client('{"suggestions":[{"description":""}]}').llm, true)).toEqual([])
  })
})

describe('proposeTurnNextSteps', () => {
  it('orders by confidence, caps at three, names the turn-end rule, clips the reply', async () => {
    const { llm, calls } = client(JSON.stringify({ suggestions: [S({ description: 'l', confidence: 'low' }), S({ description: 'h' }), S({ description: 'm', confidence: 'medium' }), S({ description: 'h2' })] }))
    const out = await proposeTurnNextSteps({ userMessage: 'Compare', reply: 'x'.repeat(2000) }, llm, true)
    expect(out.map((o) => o.description)).toEqual(['h', 'h2', 'm'])
    expect(calls[0][0].content).toContain('clickable options')
    expect(JSON.parse(calls[0][1].content).rationale).toHaveLength(1500)
  })
  it('makes no call on an empty message, empty reply or when off', async () => {
    const { llm, calls } = client('{}')
    await proposeTurnNextSteps({ userMessage: ' ', reply: 'r' }, llm, true)
    await proposeTurnNextSteps({ userMessage: 'u', reply: '' }, llm, true)
    await proposeTurnNextSteps({ userMessage: 'u', reply: 'r' }, llm, false)
    expect(calls).toHaveLength(0)
  })
})

describe('policy and language', () => {
  it('promotion', () => { expect((['high', 'medium', 'low'] as const).map(classifySuggestionPromotion)).toEqual(['auto', 'pending_confirm', 'session_only']) })
  it('English is named when two common words are seen', () => {
    expect(suggestionLanguage(['please fix the page'])).toBe('English')
    expect(suggestionLanguage(['bitte'])).toContain('language of the user')
  })
})

describe('context', () => {
  const T: ChatMessage[] = [{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }, { role: 'user', content: 'now' }, { role: 'assistant', content: 'reply' }]
  it('drops the current exchange and skips empty and tool messages', () => {
    expect(summarizeConversation(T, { userMessage: 'now' }).map((m) => m.content)).toEqual(['a', 'b'])
    expect(summarizeConversation([...T, { role: 'tool', content: 'x' } as ChatMessage, { role: 'user', content: ' ' }]).length).toBe(4)
  })
  it('goals: focus first, abandoned and cancelled left out, suggestions only for non-focus', () => {
    const rec = { threads: [
      { id: 'a', status: 'DONE', successCriteria: 'A', tasks: [], suggestions: [{ description: 's1' }, { description: 's2' }, { description: 's3' }, { description: 's4' }] },
      { id: 'b', status: 'ACTIVE', successCriteria: 'B', tasks: [{ description: 't', status: 'READY' }, { description: 'c', status: 'READY', cancelled: true }] },
      { id: 'c', status: 'ABANDONED', successCriteria: 'C', tasks: [] },
    ] }
    const g = summarizeGoalGraph(rec, 'a')
    expect(g.map((x) => [x.goal, x.focus])).toEqual([['A', true], ['B', false]])
    expect(g[0].openSuggestions).toBeUndefined()
    expect(summarizeGoalGraph(rec).map((x) => x.goal)).toEqual(['B', 'A'])
    expect(summarizeGoalGraph(rec)[1].openSuggestions).toEqual(['s1', 's2', 's3'])
    expect(summarizeGoalGraph(undefined)).toEqual([])
    expect(summarizeGoalGraph(rec)[0].tasks).toEqual([{ description: 't', status: 'READY' }])
  })
  it('steps and the built context leave empty parts out', () => {
    expect(summarizeSteps([{ tool: 'read_file', path: 'a' }])).toEqual(['read_file a'])
    expect(buildNextStepContext({})).toEqual({ conversation: undefined, goals: undefined, stepsThisTurn: undefined })
  })
})
