// What a design's `plans` become: src/plans.ts (durable plans over the shared plan store and approval: draft, stage, a person's decision, progress)
// and test/plans.test.ts. The plan itself (its steps) comes from the app or a drafting model; this part keeps it and moves it through approval.
// Nothing is written for a design that has no `plans`.
import type { AppDesign } from '@buildaharness/flow-spec/design'
import { RT, assemble, lit, type SectionFile, type, value } from './section-support.js'
import { Lines, str } from './text.js'

const CORE = `export type PlanTask = PlanTaskBase
export type PlanRecord = PlanRecordBase<PlanTask>

/** The steps of a plan as the app or a drafting model gives them. */
export interface PlanStep {
  id: string
  description: string
  depends_on?: string[]
}

export interface PlansPorts {
  /** Where each session's plan is kept (the design's \`plans.store\`). */
  memory: MemoryAdapter
  features?: PlansFeaturesLike
  now?: () => string
}

export class PlansOffError extends Error {
  constructor() {
    super('Plans are off. Turn on the feature that enables them first.')
    this.name = 'PlansOffError'
  }
}

export function createPlans(ports: PlansPorts) {
  const now = ports.now ?? (() => new Date().toISOString())
  const store = createPlanStore<PlanRecord>({ memory: ports.memory, keyPrefix: \`plan:\${PLANS.store}:\`, now })
  const enabled = (): boolean => {
    if (PLANS.feature === undefined) return true
    return PLANS.featureKind === 'mode' ? ports.features?.featureMode(PLANS.feature as never) !== PLANS.offChoice : ports.features?.featureOn(PLANS.feature as never) === true
  }
  const need = async (sessionId: string): Promise<PlanRecord> => {
    const plan = await store.load(sessionId)
    if (!plan) throw new Error(\`session "\${sessionId}" has no plan\`)
    return plan
  }
  return {
    /** Whether plans are on now. */
    enabled,
    /** Starts a plan in \`drafting\`: the steps are checked (at most \`maxTasks\`, no dependency on a missing step, no circle) and kept. */
    async draft(sessionId: string, input: { successCriteria: string; templateName?: string; steps: PlanStep[] }): Promise<PlanRecord> {
      if (!enabled()) throw new PlansOffError()
      if (input.steps.length === 0) throw new Error('a plan needs at least one step')
      if (input.steps.length > PLANS.maxTasks) throw new Error(\`a plan may have at most \${PLANS.maxTasks} steps; this one has \${input.steps.length}\`)
      const tasks = sanitizeTaskDependencies(input.steps.map((s) => ({ id: s.id, description: s.description, depends_on: s.depends_on ?? [], status: 'PENDING' as const })))
      const plan: PlanRecord = { templateName: input.templateName ?? null, successCriteria: input.successCriteria, tasks, mode: 'drafting', executingOnPlan: false, updatedAt: now() }
      await store.save(sessionId, plan)
      return plan
    },
    /** Puts the drafted plan up for a person's yes: it gets an approval id, and nothing runs until the decision. */
    async stage(sessionId: string): Promise<PlanRecord> {
      const plan = await need(sessionId)
      if (plan.mode !== 'drafting') throw new Error(\`the plan is \${plan.mode}, not drafting\`)
      return store.stage(sessionId, plan)
    },
    /** A person's answer to a staged plan. \`approve_trusted\` is not offered by this design. */
    async resolve(sessionId: string, input: { planApprovalId: string; decision: unknown; edits?: PlanApprovalEdits }): Promise<PlanApprovalResolution<PlanRecord>> {
      if (input.decision === 'approve_trusted') return { kind: 'unrecognised', decision: input.decision, plan: await need(sessionId) }
      return resolvePlanApproval<PlanRecord>(input, {
        load: () => store.load(sessionId),
        abandon: (plan) => store.abandon(sessionId, plan),
        cancelTask: (plan, taskId) => store.cancelTask(sessionId, plan, taskId),
        editTask: (plan, taskId, text) => store.editTask(sessionId, plan, taskId, text),
        activate: (plan) => store.activate(sessionId, plan),
      })
    },
    /** The plan, how far it is, and the step to do next. */
    async status(sessionId: string): Promise<{ plan: PlanRecord; completionPct: number; next: PlanTask | null; text: string } | null> {
      const plan = await store.load(sessionId)
      return plan ? { plan, completionPct: planCompletionPct(plan), next: nextPendingTask(plan), text: formatPlanProgress(plan) } : null
    },
    /** Folds the statuses a run ended with into the plan; the plan is done once every step is complete. */
    async recordRun(sessionId: string, statuses: { id: string; status: PlanTaskStatus }[], notes?: Record<string, string>): Promise<PlanRecord> {
      return store.recordRun(sessionId, await need(sessionId), statuses, notes)
    },
  }
}

export type Plans = ReturnType<typeof createPlans>`

export function plansFile(d: Pick<AppDesign, 'plans' | 'features'>, header: string): string {
  const p = d.plans!
  const f = p.feature ? d.features?.find((x) => x.id === p.feature) : undefined
  const code = new Lines()
  code.push('/** What the design says about plans. */')
  code.block('export const PLANS = {', () => {
    code.push(`store: ${str(p.store)},`, `maxTasks: ${p.max_tasks ?? 12},`, `feature: ${p.feature ? str(p.feature) : 'undefined'} as string | undefined,`, `featureKind: ${f ? str(f.kind) : 'undefined'} as 'switch' | 'mode' | undefined,`, `offChoice: ${f?.choices ? str(f.choices[0]!) : 'undefined'} as string | undefined,`)
  }, '}')
  code.blank()
  code.push('interface PlansFeaturesLike {', `  featureOn(id: ${d.features?.some((x) => x.kind === 'switch') ? 'SwitchId' : 'never'}): boolean`, `  featureMode(id: ${d.features?.some((x) => x.kind === 'mode') ? 'ModeId' : 'never'}): string`, '}', '')
  code.push(CORE)
  return assemble(header, code.toString(), [
    value(RT, 'createPlanStore'), value(RT, 'formatPlanProgress'), value(RT, 'nextPendingTask'), value(RT, 'planCompletionPct'), value(RT, 'resolvePlanApproval'), value(RT, 'sanitizeTaskDependencies'),
    type(RT, 'MemoryAdapter'), type(RT, 'PlanApprovalEdits'), type(RT, 'PlanApprovalResolution'), type(RT, 'PlanRecordBase'), type(RT, 'PlanTaskBase'), type(RT, 'PlanTaskStatus'),
    type('./features.js', 'SwitchId'), type('./features.js', 'ModeId'),
  ])
}

export function plansTestFile(d: Pick<AppDesign, 'plans' | 'features'>, header: string): string {
  const p = d.plans!
  const f = p.feature ? d.features?.find((x) => x.id === p.feature) : undefined
  const max = p.max_tasks ?? 12
  const on = f ? (f.kind === 'mode' ? f.choices![f.choices!.length - 1]! : 'on') : ''
  const code = new Lines()
  code.push(
    `const features = { featureOn: () => ${f?.kind === 'switch' ? 'true' : 'false'}, featureMode: () => ${str(f?.kind === 'mode' ? on : 'x')} } as never`,
    "const steps = [{ id: 'a', description: 'first' }, { id: 'b', description: 'second', depends_on: ['a'] }]",
    'const make = () => createPlans({ memory: new InMemoryAdapter(), features })',
    '',
  )
  code.block("describe('plans', () => {", () => {
    code.block("it('a plan is drafted, put up for approval, runs only after a yes, and is done when every step is', async () => {", () => {
      code.push(
        'const plans = make()',
        "const drafted = await plans.draft('s', { successCriteria: 'both steps done', steps })",
        "expect(drafted.mode).toBe('drafting')",
        "const staged = await plans.stage('s')",
        "expect(staged).toMatchObject({ mode: 'awaiting_approval' })",
        "expect(typeof staged.planApprovalId).toBe('string')",
        "expect(await plans.resolve('s', { planApprovalId: 'not-it', decision: 'approve' })).toEqual({ kind: 'stale' })",
        "expect((await plans.status('s'))!.plan.mode).toBe('awaiting_approval')",
        "expect(await plans.resolve('s', { planApprovalId: staged.planApprovalId!, decision: 'approve' })).toEqual({ kind: 'approved' })",
        "expect((await plans.status('s'))).toMatchObject({ plan: { mode: 'active', executingOnPlan: true }, completionPct: 0, next: { id: 'a' } })",
        "await plans.recordRun('s', [{ id: 'a', status: 'COMPLETE' }])",
        "expect((await plans.status('s'))!.next!.id).toBe('b')",
        "const done = await plans.recordRun('s', [{ id: 'a', status: 'COMPLETE' }, { id: 'b', status: 'COMPLETE' }])",
        "expect(done).toMatchObject({ mode: 'done', executingOnPlan: false })",
      )
    }, '})')
    code.blank()
    code.block("it('a declined plan is abandoned, an edit is checked before anything is written, and approve and trust is not offered', async () => {", () => {
      code.push(
        'const plans = make()',
        "await plans.draft('s', { successCriteria: 'x', steps })",
        "const staged = await plans.stage('s')",
        "expect((await plans.resolve('s', { planApprovalId: staged.planApprovalId!, decision: 'approve_trusted' })).kind).toBe('unrecognised')",
        "expect((await plans.resolve('s', { planApprovalId: staged.planApprovalId!, decision: 'approve_with_edits', edits: { cancelTaskIds: ['nope'] } })).kind).toBe('failed')",
        "expect((await plans.status('s'))!.plan.mode).toBe('awaiting_approval')",
        "expect(await plans.resolve('s', { planApprovalId: staged.planApprovalId!, decision: 'decline' })).toEqual({ kind: 'declined' })",
        "expect((await plans.status('s'))!.plan.mode).toBe('abandoned')",
      )
    }, '})')
    code.blank()
    code.block("it('refuses a plan with no steps or too many, and repairs a step that waits on one that is not there', async () => {", () => {
      code.push(
        'const plans = make()',
        "await expect(plans.draft('s', { successCriteria: 'x', steps: [] })).rejects.toThrow(/at least one step/)",
        `await expect(plans.draft('s', { successCriteria: 'x', steps: Array.from({ length: ${max + 1} }, (_, i) => ({ id: 's' + i, description: 'd' })) })).rejects.toThrow(/at most ${max} steps/)`,
        "const plan = await plans.draft('s', { successCriteria: 'x', steps: [{ id: 'a', description: 'd', depends_on: ['ghost'] }] })",
        'expect(plan.tasks[0]!.depends_on).toEqual([])',
      )
    }, '})')
    if (f) {
      code.blank()
      code.block(`it(${str(`plans stay off while ${f.id} is off`)}, async () => {`, () => {
        code.push(
          `const off = createPlans({ memory: new InMemoryAdapter(), features: { featureOn: () => false, featureMode: () => ${str(f.choices?.[0] ?? 'x')} } as never })`,
          'expect(off.enabled()).toBe(false)',
          "await expect(off.draft('s', { successCriteria: 'x', steps })).rejects.toBeInstanceOf(PlansOffError)",
          'expect(make().enabled()).toBe(true)',
        )
      }, '})')
    }
  }, '})')
  void lit
  return assemble(header, code.toString(), [value('../src/plans.js', 'createPlans'), value('../src/plans.js', 'PlansOffError'), value('vitest', 'describe'), value('vitest', 'expect'), value('vitest', 'it'), value(RT, 'InMemoryAdapter')])
}

/** The files of a design's plans; none for a design without. */
export function planFiles(d: AppDesign, header: string): SectionFile[] {
  if (!d.plans) return []
  return [
    { path: 'src/plans.ts', content: plansFile(d, header) },
    { path: 'test/plans.test.ts', content: plansTestFile(d, header) },
  ]
}
