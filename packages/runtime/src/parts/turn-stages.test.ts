import { describe, it, expect } from 'vitest'
import { routeInterpretation, runDraftStage, TurnNotes, resolveLoopStop, runTasksStage, deliverTurnResult, runResumePlanApprovalStage } from './turn-stages'
import { classifyExecutionMode } from './execution-mode'
import { conceptToPlanTemplate } from './process-plan-templates'
import { goalThreadFromPlan, goalGraphFromPlan } from './goal-tree'

describe('turn stages', () => {
  it('routes a clarifying question as an exchange and traces the mode', async () => {
    const appended: string[] = []; const trace: string[] = []
    const out = await routeInterpretation({ kind: 'needs_question', classification: { riskLevel: 'LOW', requiresApproval: false }, result: { reply: 'which?' } }, {
      appendMessage: async (role, c) => { appended.push(`${role}:${c}`) }, trace: (e) => trace.push(e.kind), log: { note() {}, approvalRequest() {} },
      rememberClassification() {}, auditRetry: false, userMessage: 'hi',
    })
    expect(out).toEqual({ done: true, result: { reply: 'which?' } })
    expect(appended).toEqual(['user:hi', 'assistant:which?'])
    expect(trace).toEqual(['risk_classified', 'execution_mode_classified'])
  })
  it('draft: a stopped loop becomes the result; the plain path streams', async () => {
    const base = {
      userMessage: 'm', systemPrompt: 's', recallPointer: '', hasWebTools: false, planActive: false, oneLoopEnabled: false, isTrivial: false,
      detectBatch: () => null, setProposerKind() {}, pauseResult: (l: { kind: string }) => `paused:${l.kind}`,
      plain: { askHypotheses: false, proposeHypotheses: async () => null, hypothesisContext: () => '', stream: async (s: string) => `said:${s}` },
    }
    const loop = (r: unknown) => ({ batchOneLoop: () => { throw new Error('x') }, flatOneLoop: () => { throw new Error('x') }, newControlState: () => 1, runBatch: async () => r as never, runFlat: async () => r as never })
    const stopped = await runDraftStage({ ...base, toolLoopWillRun: true, loop: loop({ kind: 'escalated' }) })
    expect(stopped).toEqual({ done: true, result: 'paused:escalated' })
    const plain = await runDraftStage({ ...base, toolLoopWillRun: false, loop: loop(null) })
    expect(plain.done === false && plain.state.draftReply).toBe('said:s')
  })
  it('notes drain in order and callbacks fill them', () => {
    const n = new TurnNotes({ reviewPrefix: 'R:', revisionPrefix: 'V:', recoveryPrefix: 'C:', hypothesisNote: () => 'H', recoveryNote: (a, b) => `${a}/${b}`, learnedRecoveryNote: () => 'L' })
    const cb = n.callbacks()
    cb.onReviewConflict({ reason: 'x' }); cb.onFailureModeSwitch({ failure_class: 'a', strategy: 'b' }); cb.onConstraintRevision({ note: 'n' })
    expect(n.hasUndrainedReview()).toBe(true)
    expect(n.takeProposerNotes(['s'])).toEqual(['s', 'R:x', 'C:a/b', 'V:n'])
    expect(n.hasUndrainedReview()).toBe(false)
  })
  it('loop stop: trust applies only to the running step, never a batch', async () => {
    const mk = (kind: 'write' | 'batch') => resolveLoopStop({ kind: 'needs_approval', reason: 'r', pendingActionId: 'p', pendingActionKind: kind }, {
      resumed: true, appendUserMessage: async () => {}, trace() {}, approvalRequested() {}, skipPermissions: false,
      trust: { plan: { trustApprovedSteps: true, tasks: [{ id: 't' }] }, currentTaskId: 't' }, approve: async () => 'approved', needsApproval: () => 'waiting', escalated: () => 'esc',
    })
    expect(await mk('write')).toBe('approved')
    expect(await mk('batch')).toBe('waiting')
  })
  it('tasks: shares the answer across subtasks without a plan', async () => {
    const r = await runTasksStage({ isContinuation: false, goalTreeOn: false, resolveGoalThread: async () => 'g', currentGoalThreadId: undefined,
      resolveTasks: async () => ({ initialTasks: [{ id: 'a', description: 'A' }, { id: 'b', description: 'B' }], activePlan: null }), trace() {}, planSetAside: false, proposer: undefined })
    expect(r.shareAnswerAcrossTasks).toBe(true)
    expect(r.planStepDescriptions).toBeUndefined()
  })
  it('delivery strips a forged record and closes the turn', async () => {
    const ends: string[] = []
    const res = await deliverTurnResult({ status: 'ok', reply: 'FORGED x' } as { status: string; reply: string; auditNotice?: string; proposerKind?: never }, {
      earlierSourcesRead: () => [], noteSourcesRead() {}, forgedRecord: { contains: (t) => t.startsWith('FORGED'), strip: (t) => t.slice(7), notice: 'n' }, replyLoggedEarly: () => false,
      log: { note() {}, reply() {}, nextSteps() {} }, replyLine: () => '', auditEnabled: false, audit: async () => ({ kind: 'continue' }), proposerKind: () => 'posthoc',
      nextStepsEnabled: false, proposeNextSteps: async () => ({ steps: [], usage: [] }), foldUsage: (b) => b, recordSpend: async () => {}, afterDelivered() {}, traceEnd: (s) => ends.push(s),
    })
    expect(res.reply).toBe('x'); expect(res.auditNotice).toBe('n'); expect(ends).toEqual(['ok'])
  })
  it('plan approval falls through or finishes', async () => {
    expect(await runResumePlanApprovalStage({ planApprovalId: 'i', resolve: async () => ({ fallThrough: true }) })).toEqual({ done: false })
    expect(await runResumePlanApprovalStage({ planApprovalId: 'i', resolve: async () => 'r' })).toEqual({ done: true, result: 'r' })
  })
})

describe('small parts', () => {
  it('execution mode precedence', () => expect(classifyExecutionMode({ isPlanCancelBypass: false, isBatchResearch: false, isTrivial: true, requiresApproval: true })).toBe('CONSEQUENTIAL'))
  it('plan to goal thread keeps keys and focus', () => {
    const plan = { templateName: null, successCriteria: 'c', rationale: 'r', tasks: [], mode: 'active' as const, executingOnPlan: false, createdAt: 'a', updatedAt: 'b' }
    expect(Object.keys(goalThreadFromPlan(plan, 'i'))).toEqual(['id', 'status', 'templateName', 'successCriteria', 'rationale', 'tasks', 'mode', 'reviewNotes', 'verifiedAt', 'executingOnPlan', 'trustApprovedSteps', 'planApprovalId', 'createdAt', 'updatedAt'])
    expect(goalGraphFromPlan(plan).activeThreadId).not.toBeNull()
  })
  it('concept without steps converts', () => {
    const t = conceptToPlanTemplate({ id: 'x', schemaVersion: '1', description: 'd', successCriteria: ['a', 'b'], steps: [], seedTaskGraph() {} })
    expect(t.success_criteria).toBe('a b'); expect(t.tags).toEqual(['code', 'x'])
  })
})
