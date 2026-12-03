import { describe, it, expect } from 'vitest'
import { runReplyAuditStage, type AuditStageResult } from './reply-audit-stage'
import { createRetryBudget } from './turn-guard'
import { CLEAN_AUDIT, type ReplyAudit } from './reply-audit'

function ports(audit: ReplyAudit, over: Record<string, unknown> = {}) {
  const notes: string[] = []
  const spent: unknown[] = []
  const nudges: string[] = []
  let marks = 0
  const p = {
    userMessage: 'fix the bug', recorded: [] as string[], commandOutputCount: 0, isCorrection: false, forgedRecord: false,
    runAudit: async (onUsage: (u: { inputTokens: number; outputTokens: number }) => void) => { onUsage({ inputTokens: 1, outputTokens: 1 }); return { ...audit } },
    budget: createRetryBudget(1),
    retryTurn: async (n: string): Promise<AuditStageResult> => { nudges.push(n); return { status: 'ok', reply: 'fixed' } },
    acceptCorrection: (r: AuditStageResult) => r.status === 'ok',
    recordSpend: async (u: unknown) => { spent.push(u) },
    note: (c: string) => notes.push(c),
    markCorrection: () => { marks++ },
    ...over,
  }
  return { p, notes, spent, nudges, marks: () => marks }
}

describe('runReplyAuditStage', () => {
  it('a clean audit logs once, folds its usage and continues', async () => {
    const t = ports(CLEAN_AUDIT)
    const r: AuditStageResult = { status: 'ok', reply: 'done' }
    expect(await runReplyAuditStage(r, t.p)).toEqual({ kind: 'continue' })
    expect(t.notes[0]).toContain('reply audit: clean')
    expect(r.usage?.inputTokens).toBe(1)
  })
  it('a flagged reply runs one correction and returns it', async () => {
    const t = ports({ ...CLEAN_AUDIT, claimsUnrecordedWork: true })
    const r: AuditStageResult = { status: 'ok', reply: 'I edited it' }
    const out = await runReplyAuditStage(r, t.p)
    expect(out.kind).toBe('retried')
    expect(t.nudges).toHaveLength(1)
    expect(t.marks()).toBe(1)
    expect(t.spent).toHaveLength(1)
    expect(t.p.budget.remaining()).toBe(0)
  })
  it('a correction that throws keeps the flagged reply with the notice', async () => {
    const t = ports({ ...CLEAN_AUDIT, claimsUnrecordedWork: true }, { retryTurn: async () => { throw new Error('boom') } })
    const r: AuditStageResult = { status: 'ok', reply: 'I edited it' }
    expect(await runReplyAuditStage(r, t.p)).toEqual({ kind: 'kept' })
    expect(r.auditNotice).toBeTruthy()
    expect(t.notes.some((n) => n.includes('the audit retry failed (boom)'))).toBe(true)
  })
  it('an unfinished correction keeps the flagged reply', async () => {
    const t = ports({ ...CLEAN_AUDIT, claimsUnrecordedWork: true }, { retryTurn: async () => ({ status: 'escalated' }) })
    expect(await runReplyAuditStage({ status: 'ok', reply: 'x' }, t.p)).toEqual({ kind: 'kept' })
    expect(t.notes.some((n) => n.includes('did not complete (escalated)'))).toBe(true)
  })
  it('a correction turn is retried again only for an announcement or non-answer, and never past the budget', async () => {
    const t = ports({ ...CLEAN_AUDIT, claimsUnrecordedWork: true }, { isCorrection: true })
    expect((await runReplyAuditStage({ status: 'ok', reply: 'x' }, t.p)).kind).toBe('continue')
    expect(t.nudges).toHaveLength(0)
    const t2 = ports({ ...CLEAN_AUDIT, promisesWorkNotDone: true }, { isCorrection: true, budget: createRetryBudget(1, 0) })
    expect((await runReplyAuditStage({ status: 'ok', reply: 'x' }, t2.p)).kind).toBe('continue')
    expect(t2.nudges).toHaveLength(0)
  })
  it('a forged action record with nothing recorded counts as unrecorded work', async () => {
    const t = ports(CLEAN_AUDIT, { forgedRecord: true })
    expect((await runReplyAuditStage({ status: 'ok', reply: 'x' }, t.p)).kind).toBe('retried')
  })
})
