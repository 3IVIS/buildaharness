import { describe, it, expect } from 'vitest'
import { checkPlanEdits, isPlanDecision, resolvePlanApproval, type PlanApprovalPorts } from './plan-approval'
import type { PlanRecordBase } from './plans'

type P = PlanRecordBase & { trusted?: boolean }
const staged = (): P => ({
  templateName: null, successCriteria: 's', mode: 'awaiting_approval', executingOnPlan: false, planApprovalId: 'id1', updatedAt: 'u',
  tasks: ['t1', 't2', 't3'].map((id) => ({ id, description: id, depends_on: [], status: 'PENDING' as const })),
})

function ports(plan: P | null, failOn?: string) {
  const calls: string[] = []
  const p: PlanApprovalPorts<P> = {
    load: async () => plan,
    abandon: async () => { calls.push('abandon') },
    cancelTask: async (pl, id) => { calls.push(`cancel ${id}`); if (failOn === `cancel ${id}`) throw new Error('x'); return { ...pl, tasks: pl.tasks.filter((t) => t.id !== id) } },
    editTask: async (pl, id, d) => { calls.push(`edit ${id}`); return { ...pl, tasks: pl.tasks.map((t) => (t.id === id ? { ...t, description: d } : t)) } },
    activate: async (pl) => { calls.push(`activate ${pl.tasks.map((t) => t.description).join(',')}${pl.trusted ? ' trusted' : ''}`); if (failOn === 'activate') throw new Error('x') },
    trust: (pl) => ({ ...pl, trusted: true }),
  }
  return { p, calls }
}

describe('plan_approval', () => {
  it('knows the four decisions only', () => {
    expect(['approve', 'approve_trusted', 'approve_with_edits', 'decline'].every(isPlanDecision)).toBe(true)
    expect([undefined, 'sure', 5, ''].some(isPlanDecision)).toBe(false)
  })

  it('is stale for a missing plan, another mode or another id; nothing is touched', async () => {
    for (const plan of [null, { ...staged(), mode: 'active' as const }, { ...staged(), planApprovalId: 'other' }]) {
      const { p, calls } = ports(plan)
      expect(await resolvePlanApproval({ planApprovalId: 'id1', decision: 'approve' }, p)).toEqual({ kind: 'stale' })
      expect(calls).toEqual([])
    }
  })

  it('leaves the plan staged without a decision or with an unknown one', async () => {
    const { p, calls } = ports(staged())
    expect(await resolvePlanApproval({ planApprovalId: 'id1', decision: undefined }, p)).toMatchObject({ kind: 'no_decision' })
    expect(await resolvePlanApproval({ planApprovalId: 'id1', decision: 'sure' }, p)).toMatchObject({ kind: 'unrecognised', decision: 'sure' })
    expect(calls).toEqual([])
  })

  it('declines by abandoning, approves by activating, trust sets the mark', async () => {
    let r = ports(staged())
    expect(await resolvePlanApproval({ planApprovalId: 'id1', decision: 'decline' }, r.p)).toEqual({ kind: 'declined' })
    expect(r.calls).toEqual(['abandon'])
    r = ports(staged())
    expect(await resolvePlanApproval({ planApprovalId: 'id1', decision: 'approve', edits: { cancelTaskIds: ['t1'] } }, r.p)).toEqual({ kind: 'approved' })
    expect(r.calls).toEqual(['activate t1,t2,t3'])
    r = ports(staged())
    await resolvePlanApproval({ planApprovalId: 'id1', decision: 'approve_trusted' }, r.p)
    expect(r.calls).toEqual(['activate t1,t2,t3 trusted'])
  })

  it('applies cancels before rewordings, then activates', async () => {
    const r = ports(staged())
    const out = await resolvePlanApproval({ planApprovalId: 'id1', decision: 'approve_with_edits', edits: { editedTasks: [{ id: 't2', description: 'two' }], cancelTaskIds: ['t3'] } }, r.p)
    expect(out).toEqual({ kind: 'approved' })
    expect(r.calls).toEqual(['cancel t3', 'edit t2', 'activate t1,two'])
  })

  it('checks every edit before writing any, and fails closed with the stored plan', async () => {
    let r = ports(staged())
    expect(await resolvePlanApproval({ planApprovalId: 'id1', decision: 'approve_with_edits', edits: { cancelTaskIds: ['t1', 'zz'] } }, r.p)).toMatchObject({ kind: 'failed' })
    expect(r.calls).toEqual([])
    r = ports(staged())
    expect(await resolvePlanApproval({ planApprovalId: 'id1', decision: 'approve_with_edits', edits: { editedTasks: [{ id: 't1', description: ' ' }] } }, r.p)).toMatchObject({ kind: 'failed' })
    r = ports(staged(), 'activate')
    expect(await resolvePlanApproval({ planApprovalId: 'id1', decision: 'approve' }, r.p)).toMatchObject({ kind: 'failed', plan: { mode: 'awaiting_approval' } })
    expect(() => checkPlanEdits(staged(), { cancelTaskIds: ['t1'] })).not.toThrow()
  })

  it('refuses approve_trusted without a trust port (fail closed)', async () => {
    const r = ports(staged())
    delete r.p.trust
    expect(await resolvePlanApproval({ planApprovalId: 'id1', decision: 'approve_trusted' }, r.p)).toMatchObject({ kind: 'failed' })
    expect(r.calls).toEqual([])
  })
})
