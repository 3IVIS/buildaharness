import { describe, expect, it } from 'vitest'
import { interpretIntentWithPorts, resolveTasksWithPorts, type InterpretPorts, type ResolveTasksPorts } from './turn-interpretation'

interface Cl { riskLevel: string; isReminderRequest?: boolean; isAbandonRequest?: boolean; matchedPlanTemplate?: string | null; decomposed?: { id: string; description: string; depends_on: string[] }[] }
interface Plan { tasks: string[] }

function ports(over: { cl?: Cl; decision?: 'ALLOW' | 'REQUIRE_APPROVAL'; plan?: Plan | null; cancel?: boolean; ambiguous?: boolean; guard?: boolean } = {}) {
  const log: string[] = []
  const p: InterpretPorts<string, Cl, Plan, string, { taskId: string }> = {
    loadActivePlan: async () => over.plan ?? null,
    matchTaskCancel: () => (over.cancel ? { taskId: 't1' } : null),
    cancelTask: async (_s, plan, id) => { log.push(`cancel ${id}`); return plan },
    cancelOutcome: () => ({ result: 'cancelled', reply: 'ok', planUpdated: { templateName: null, completionPct: 50 } }),
    classify: async (i) => { log.push(`classify ${i.hasActivePlan}`); return over.cl ?? { riskLevel: 'LOW' } },
    inherit: (c) => ({ ...c, riskLevel: 'INHERITED' }),
    approvalDecision: () => over.decision ?? 'ALLOW',
    createReminder: async (m) => { log.push(`reminder ${m}`) },
    checkAmbiguity: async () => { log.push('ambiguity'); return { ambiguous: over.ambiguous ?? false, question: 'which?' } },
    ambiguityGuardEnabled: over.guard ?? false,
    questionResult: (_c, q) => `question ${q}`,
    approvalResult: () => 'approval',
  }
  return { p, log }
}
const base = { userMessage: 'm', sessionId: 's', toolLoopWillRun: false, approved: false, dangerouslySkipPermissions: false, onUsage: () => undefined }

describe('interpretIntentWithPorts', () => {
  it('a plan cancel returns before any classification', async () => {
    const { p, log } = ports({ plan: { tasks: [] }, cancel: true })
    const r = await interpretIntentWithPorts(base, p)
    expect(r).toMatchObject({ kind: 'bypass', result: 'cancelled', transcriptAppend: { user: 'm', assistant: 'ok' } })
    expect(log).toEqual(['cancel t1'])
  })
  it('a medium reminder request stores a record only with no tool loop', async () => {
    const cl = { riskLevel: 'MEDIUM', isReminderRequest: true }
    const a = ports({ cl }); await interpretIntentWithPorts(base, a.p)
    expect(a.log).toContain('reminder m')
    const b = ports({ cl }); await interpretIntentWithPorts({ ...base, toolLoopWillRun: true }, b.p)
    expect(b.log).not.toContain('reminder m')
  })
  it('the approval gate asks first, then waits; an approved message is not questioned', async () => {
    const q = ports({ decision: 'REQUIRE_APPROVAL', ambiguous: true })
    expect((await interpretIntentWithPorts(base, q.p)).kind).toBe('needs_question')
    const w = ports({ decision: 'REQUIRE_APPROVAL' })
    expect((await interpretIntentWithPorts(base, w.p)).kind).toBe('needs_approval')
    const ok = ports({ decision: 'REQUIRE_APPROVAL' })
    const r = await interpretIntentWithPorts({ ...base, approved: true }, ok.p)
    expect(r.kind).toBe('proceed')
    expect(ok.log).not.toContain('ambiguity')
  })
  it('the tool-loop question needs the guard and a medium or high risk; unknown risk is never questioned', async () => {
    const off = ports({ cl: { riskLevel: 'HIGH' } }); await interpretIntentWithPorts({ ...base, toolLoopWillRun: true }, off.p)
    expect(off.log).not.toContain('ambiguity')
    const on = ports({ cl: { riskLevel: 'HIGH' }, guard: true }); await interpretIntentWithPorts({ ...base, toolLoopWillRun: true }, on.p)
    expect(on.log).toContain('ambiguity')
    const unk = ports({ cl: { riskLevel: 'UNKNOWN' }, decision: 'REQUIRE_APPROVAL', guard: true }); await interpretIntentWithPorts(base, unk.p)
    expect(unk.log).not.toContain('ambiguity')
  })
  it('an inherited classification skips the call', async () => {
    const { p, log } = ports()
    const r = await interpretIntentWithPorts({ ...base, inheritedClassification: { riskLevel: 'LOW' } }, p)
    expect(log).toEqual([])
    expect(r).toMatchObject({ kind: 'proceed', classification: { riskLevel: 'INHERITED' } })
  })
})

function rports(over: Partial<ResolveTasksPorts<string, Cl, Plan>> = {}) {
  const log: string[] = []
  const p: ResolveTasksPorts<string, Cl, Plan> = {
    decompositionOn: () => false,
    tasksFromItems: (items) => items.map((i) => i.description),
    decomposedItems: (c) => c.decomposed,
    planTasks: (plan) => plan.tasks,
    abandonRequested: (c) => c.isAbandonRequest === true,
    abandonPlan: async () => { log.push('abandon') },
    looksLikeCodingFact: () => true,
    reframeAllowed: () => true,
    reframe: async () => { log.push('reframe'); return 'reframed' },
    taskId: () => 'respond',
    ...over,
  }
  return { p, log }
}
const rb = { userMessage: 'do it', sessionId: 's', onUsage: () => undefined }

describe('resolveTasksWithPorts', () => {
  it('off: the message as one task, no reframe, and the trace of a new plan match', async () => {
    const { p, log } = rports()
    const r = await resolveTasksWithPorts({ ...rb, classification: { riskLevel: 'HIGH', matchedPlanTemplate: 'x', decomposed: [{ id: 'a', description: 'A', depends_on: [] }] }, planForCancelCheck: null }, p)
    expect(r.initialTasks).toEqual(['do it'])
    expect(r.planClassifiedTrace).toEqual({ isCandidate: true, matchedTemplate: 'x' })
    expect(log).toEqual([])
  })
  it('on: the decomposition, and a reframe only for a single non-low task', async () => {
    const on = rports({ decompositionOn: () => true })
    const r = await resolveTasksWithPorts({ ...rb, classification: { riskLevel: 'HIGH', decomposed: [{ id: 'a', description: 'A', depends_on: [] }, { id: 'b', description: 'B', depends_on: ['a'] }] }, planForCancelCheck: null }, on.p)
    expect(r.initialTasks).toEqual(['A', 'B'])
    expect(on.log).toEqual([])
    const one = rports({ decompositionOn: () => true })
    const r2 = await resolveTasksWithPorts({ ...rb, classification: { riskLevel: 'HIGH' }, planForCancelCheck: null }, one.p)
    expect(r2.initialTasks).toEqual(['reframed'])
    const low = rports({ decompositionOn: () => true })
    await resolveTasksWithPorts({ ...rb, classification: { riskLevel: 'LOW' }, planForCancelCheck: null }, low.p)
    expect(low.log).toEqual([])
  })
  it('an active plan drives the tasks, a plan question keeps it but runs one task, abandon drops it', async () => {
    const plan = { tasks: ['p1', 'p2'] }
    const a = rports()
    const r = await resolveTasksWithPorts({ ...rb, classification: { riskLevel: 'LOW' }, planForCancelCheck: plan }, a.p)
    expect(r).toMatchObject({ initialTasks: ['p1', 'p2'], activePlan: plan })
    expect(r.planClassifiedTrace).toBeUndefined()
    const q = await resolveTasksWithPorts({ ...rb, classification: { riskLevel: 'LOW' }, planForCancelCheck: plan, planQuestion: true }, a.p)
    expect(q).toMatchObject({ initialTasks: ['do it'], activePlan: plan })
    const ab = rports()
    const d = await resolveTasksWithPorts({ ...rb, classification: { riskLevel: 'LOW', isAbandonRequest: true }, planForCancelCheck: plan }, ab.p)
    expect(d.activePlan).toBeNull()
    expect(ab.log).toEqual(['abandon'])
  })
})
