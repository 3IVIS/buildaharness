import { describe, it, expect } from 'vitest'
import type { ChatMessage, ILLMClient, LLMStructuredResponse } from '../llm-client'
import { describePlanDraft, draftPlanRevision, PLAN_DRAFT_RETRY_REMINDER, readPlanDraftTurn } from './plan-drafting'

class Client implements ILLMClient {
  requests: ChatMessage[][] = []
  constructor(private readonly replies: (string | Error)[]) {}
  async *callChat(): AsyncIterable<string> { yield '' }
  async callChatSync(): Promise<string> { return '' }
  async callChatStructured(messages: ChatMessage[]): Promise<LLMStructuredResponse> {
    this.requests.push(messages)
    const next = this.replies.shift()!
    if (next instanceof Error) throw next
    return { content: next }
  }
}
const tasks = [{ id: 't1', description: 'One', depends_on: [], risk_level: 'LOW' }, { id: 't2', description: 'Two', depends_on: ['t1'], risk_level: 'HIGH' }]
const ok = (over: Record<string, unknown> = {}) => JSON.stringify({ reply: 'r', success_criteria: 'c', rationale: 'y', ready_for_approval: true, tasks, ...over })
const empty = { tasks: [], successCriteria: '', rationale: '' }

describe('plan_drafting', () => {
  it('shows the running draft, or says there is none', () => {
    expect(describePlanDraft(empty)).toBe('(No draft yet — this is the first message.)')
    expect(describePlanDraft({ tasks: [{ id: 't1', description: 'One', depends_on: ['a', 'b'] }], successCriteria: 'c', rationale: 'y' })).toBe('Current draft:\nSuccess criteria: c\nRationale: y\nTasks:\n- id: t1; One; depends_on: [a, b]; risk: LOW')
  })

  it('reads a draft: drops invalid tasks, a non-boolean ready flag is false, a question forces not ready', () => {
    const turn = readPlanDraftTurn({ reply: 'r', success_criteria: 'c', rationale: 'y', ready_for_approval: 'yes', tasks: [...tasks, { id: 'bad' }, 5] })!
    expect(turn.tasks.map((t) => [t.id, t.riskLevel])).toEqual([['t1', 'LOW'], ['t2', 'HIGH']])
    expect(turn.readyForApproval).toBe(false)
    const q = { id: 'q', question: '?', options: [{ label: 'A' }, { label: 'B' }] }
    expect(readPlanDraftTurn({ reply: 'r', success_criteria: 'c', rationale: 'y', ready_for_approval: true, tasks, question: q })).toMatchObject({ readyForApproval: false, question: q })
    expect(readPlanDraftTurn({ reply: 'r', success_criteria: 'c', rationale: 'y', ready_for_approval: true, tasks, question: q }, () => { throw new Error('range') })).toMatchObject({ readyForApproval: true, question: undefined })
    expect(readPlanDraftTurn({ reply: 'r', success_criteria: 'c', rationale: 'y', tasks, question: { id: 'q' } })!.question).toBeUndefined()
  })

  it('gives null for anything that is not a usable draft', () => {
    for (const v of [null, 'x', {}, { reply: 'r', success_criteria: 'c', rationale: 'y', tasks: [] }, { reply: 'r', success_criteria: 'c', tasks }]) expect(readPlanDraftTurn(v)).toBeNull()
  })

  it('asks once more with the reminder after prose, not after a failed call', async () => {
    const prose = new Client(['Sure.', '```json\n' + ok() + '\n```'])
    expect(await draftPlanRevision({ client: prose, userMessage: 'm', draft: empty })).toMatchObject({ reply: 'r' })
    expect(prose.requests[1].at(-1)).toEqual({ role: 'user', content: PLAN_DRAFT_RETRY_REMINDER })
    const failing = new Client([new Error('503'), ok()])
    expect(await draftPlanRevision({ client: failing, userMessage: 'm', draft: empty })).toBeNull()
    expect(failing.requests).toHaveLength(1)
    expect(await draftPlanRevision({ client: new Client(['no', 'still no']), userMessage: 'm', draft: empty })).toBeNull()
  })

  it('sends system prompt, draft, grounding and message in that order; the prompt and schema can be passed in', async () => {
    const c = new Client([ok(), ok()])
    await draftPlanRevision({ client: c, userMessage: 'msg', draft: empty, groundingContext: 'file a' })
    expect(c.requests[0].map((m) => m.role)).toEqual(['system', 'user', 'user', 'user'])
    expect(c.requests[0][2].content).toBe('Grounding — real repo state found while preparing this draft:\nfile a')
    expect(c.requests[0][3].content).toBe('msg')
    await draftPlanRevision({ client: c, userMessage: 'msg', draft: empty, system: 'MY PROMPT', retryReminder: 'AGAIN' })
    expect(c.requests[1][0]).toEqual({ role: 'system', content: 'MY PROMPT' })
  })
})
