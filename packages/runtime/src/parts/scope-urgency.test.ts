import { describe, it, expect } from 'vitest'
import type { ChatMessage, ILLMClient } from '../llm-client'
import { classifyScopeUrgency, FAIL_SAFE_CLASSIFICATION } from './scope-urgency'

function client(answer: string | 'throw') {
  const calls: ChatMessage[][] = []
  const llm = {
    async *callChat() { yield '' },
    async callChatSync() { return '' },
    async callChatStructured(messages: ChatMessage[]) { calls.push(messages); if (answer === 'throw') throw new Error('down'); return { content: answer } },
  }
  return { llm: llm as unknown as ILLMClient, calls }
}
const run = (answer: string | 'throw') => classifyScopeUrgency('add a footer', { currentGoalDescription: null }, client(answer).llm)

describe('classifyScopeUrgency', () => {
  it('passes the message and the goal as data', async () => {
    const { llm, calls } = client('{"scopeRelation":"NEW_GOAL","urgency":"DEFERRED"}')
    expect(await classifyScopeUrgency('m', { currentGoalDescription: 'g' }, llm)).toEqual({ scopeRelation: 'NEW_GOAL', urgency: 'DEFERRED' })
    expect(JSON.parse(calls[0][1].content)).toEqual({ message: 'm', currentGoal: 'g' })
  })
  it('a correction to the task in flight is always immediate', async () => {
    expect(await run('{"scopeRelation":"SAME_TASK","urgency":"DEFERRED"}')).toEqual({ scopeRelation: 'SAME_TASK', urgency: 'IMMEDIATE' })
  })
  it('any failure or unknown value queues instead of switching', async () => {
    for (const a of ['throw', 'nope', '{"scopeRelation":"MAYBE","urgency":"IMMEDIATE"}', '{"scopeRelation":"NEW_GOAL"}'] as const) expect(await run(a)).toEqual(FAIL_SAFE_CLASSIFICATION)
    expect(FAIL_SAFE_CLASSIFICATION).toEqual({ scopeRelation: 'SAME_GOAL_NEW_TASK', urgency: 'DEFERRED' })
  })
})
