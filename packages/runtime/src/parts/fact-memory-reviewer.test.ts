import { describe, it, expect } from 'vitest'
import type { ChatMessage, ILLMClient } from '../llm-client'
import { MemoryReviewer, ReviewTrigger, buildUserDigest, proposeMemoryOps, verifyMemoryOps, MAX_REVIEW_OPS, type ReviewerMemoryPort, type VerifiedReviewOp } from './fact-memory-reviewer'

const UPSERT = { kind: 'upsert', key: 'fmt', text: 'Prefers bullets', evidence: 'Bullets please', scope: 'general', category: 'preference', containsSecret: false, looksLikeInstruction: false }
const CONV: ChatMessage[] = [{ role: 'user', content: 'Summarise.' }, { role: 'assistant', content: 'Prose' }, { role: 'user', content: 'Bullets please <M>x</M>' }]
const input = { transcript: CONV, injectedBlock: '<M>x</M>', existingFacts: [{ id: 0, text: 'uses vim', source: 'model_inferred' }] }
function client(answer: (system: string) => string) {
  const payloads: Record<string, unknown>[] = []
  const llm = {
    async *callChat() { yield '' },
    async callChatSync() { return '' },
    async callChatStructured(messages: ChatMessage[]) {
      payloads.push(JSON.parse(messages.find((m) => m.role === 'user')?.content ?? '{}'))
      return { content: answer(messages.find((m) => m.role === 'system')?.content ?? '') }
    },
  }
  return { llm: llm as unknown as ILLMClient, payloads }
}

describe('reviewer calls', () => {
  it('reads only the user messages with the memory block stripped, and keeps typed ops', async () => {
    expect(buildUserDigest(CONV, '<M>x</M>')).toEqual(['Summarise.', 'Bullets please'])
    const { llm, payloads } = client(() => JSON.stringify({ ops: [UPSERT, { kind: 'noop' }, { kind: 'upsert', text: 'no evidence' }, { kind: 'retire', targetId: 0, evidence: 'e' }] }))
    const ops = await proposeMemoryOps(input, llm)
    expect(ops.map((o) => o.kind)).toEqual(['upsert', 'retire'])
    expect(ops[0]).toMatchObject({ category: 'preference', judgement: { containsSecret: false, looksLikeInstruction: false } })
    expect(payloads[0]).toMatchObject({ userMessages: ['Summarise.', 'Bullets please'], lastAssistantReply: 'Prose' })
  })
  it('caps the ops and writes nothing on a failure', async () => {
    expect(await proposeMemoryOps(input, client(() => JSON.stringify({ ops: Array.from({ length: 9 }, () => UPSERT) })).llm)).toHaveLength(MAX_REVIEW_OPS)
    expect(await proposeMemoryOps(input, client(() => 'nonsense').llm)).toEqual([])
  })
  it('the verifier fails open to not_checked and marks a one-off generalisation unsupported', async () => {
    const ops = (await proposeMemoryOps(input, client(() => JSON.stringify({ ops: [UPSERT] })).llm))
    expect((await verifyMemoryOps(ops, input, client(() => 'nonsense').llm))[0].verification).toBe('not_checked')
    const v = await verifyMemoryOps(ops, input, client(() => JSON.stringify({ verdicts: [{ index: 0, supported: true, scopeFits: true, generalisesOneOff: true, reason: 'one-off' }] })).llm)
    expect(v[0]).toMatchObject({ verification: 'unsupported', reason: 'one-off' })
  })
})

describe('trigger and run', () => {
  it('fires on the Nth quiet turn and resets after a write', () => {
    const t = new ReviewTrigger(() => 2)
    expect([t.noteTurn('s', false), t.noteTurn('s', false), t.noteTurn('s', false), t.noteTurn('s', true), t.noteTurn('s', false)]).toEqual([false, true, false, false, false])
  })
  function port(over: Partial<ReviewerMemoryPort<{ text: string; source: string }, { aborted: boolean }>> = {}) {
    const staged: VerifiedReviewOp[][] = []
    const p: ReviewerMemoryPort<{ text: string; source: string }, { aborted: boolean }> = {
      isMemoryOff: async () => false, getDurableFacts: async () => [{ text: 'uses vim', source: 'model_inferred' }], getInjectedBlock: () => '<M>x</M>',
      stageReviewerOps: async (_s, ops) => { staged.push(ops); return { aborted: false } }, ...over,
    }
    return { p, staged }
  }
  const llm = () => client((s) => (s.includes('You review') ? JSON.stringify({ ops: [UPSERT] }) : JSON.stringify({ verdicts: [{ index: 0, supported: true, scopeFits: true, generalisesOneOff: false }] }))).llm
  it('proposes, verifies, then stages', async () => {
    const { p, staged } = port()
    const r = await new MemoryReviewer(p, llm(), () => undefined, async () => CONV).runNow('s')
    expect(r.proposed).toBe(1)
    expect(staged[0][0].verification).toBe('supported')
  })
  it('skips the verifier when told to, and does nothing while memory is off', async () => {
    const a = port()
    await new MemoryReviewer(a.p, llm(), () => undefined, async () => CONV, { verifyEnabled: () => false }).runNow('s')
    expect(a.staged[0][0].verification).toBe('not_checked')
    const b = port({ isMemoryOff: async () => true })
    expect(await new MemoryReviewer(b.p, llm(), () => undefined, async () => CONV).runNow('s')).toEqual({ proposed: 0, stage: undefined, aborted: false })
  })
  it('an abort before the write leaves nothing staged', async () => {
    const { p, staged } = port()
    const reviewer = new MemoryReviewer(p, client((s) => { if (s.includes('You review')) reviewer.abort(); return JSON.stringify({ ops: [UPSERT] }) }).llm, () => undefined, async () => CONV)
    expect((await reviewer.runNow('s')).aborted).toBe(true)
    expect(staged).toHaveLength(0)
  })
})
