import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest'
import type { ChatMessage, ILLMClient, LLMStructuredResponse, FsBackend, MemoryAdapter } from '@buildaharness/runtime'
import { InMemoryAdapter } from '@buildaharness/runtime'
import { PersonalAssistant } from './assistant.js'
import { PlanService } from './plan-service.js'
import { planTasksForRun, planQuestionRoutingMode, isPlanStuck, shouldRoutePlanQuestion, stuckPlanResumeEnabled, shouldSetAsideStuckPlan, renderStuckPlanNudge, renderPlanStopNote, renderPlanStateBlock } from './plan-question.js'
import { draftPlanRevision } from './plan-drafting.js'
import type { PlanRecord } from './plan-store.js'

// Differential gate for extracting the generic half of the plan store into the shared `plans` part: the scenarios below run
// the plan flow with frozen time and numbered ids and record every stored plan record (memory and files) and every model
// request. The snapshot was taken from the code before the extraction; it must not change.

let savedLexicalOn: string | undefined
beforeAll(() => {
  savedLexicalOn = process.env.ASSISTANT_LEXICAL_ON
  process.env.ASSISTANT_LEXICAL_ON = 'plan-mode'
})
afterAll(() => {
  if (savedLexicalOn === undefined) delete process.env.ASSISTANT_LEXICAL_ON
  else process.env.ASSISTANT_LEXICAL_ON = savedLexicalOn
})

let uuidCounter = 0
beforeEach(() => {
  uuidCounter = 0
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-02T10:00:00.000Z'))
  vi.spyOn(crypto, 'randomUUID').mockImplementation(() => `00000000-0000-4000-8000-${String(++uuidCounter).padStart(12, '0')}` as `${string}-${string}-${string}-${string}-${string}`)
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

type Log = { kind: string; key: string; value: unknown }[]

function recordingMemory(log: Log): MemoryAdapter {
  const inner = new InMemoryAdapter()
  const originalSet = inner.set.bind(inner)
  inner.set = async (key: string, value: unknown, mode?: string) => {
    if (key.startsWith('plan:')) log.push({ kind: 'memory.set', key, value: JSON.parse(JSON.stringify(value)) })
    return originalSet(key, value, mode)
  }
  return inner
}

function recordingBackend(log: Log): FsBackend {
  const files = new Map<string, string>()
  return {
    async readTextFile(p) { return files.get(p) },
    async writeTextFile(p, c) {
      if (p.includes('.buildaharness/plans')) log.push({ kind: 'file.write', key: p.replace(/\.tmp-[0-9a-f-]+$/, '.tmp'), value: c })
      files.set(p, c)
    },
    async removeFile(p) {
      if (p.includes('.buildaharness/plans')) log.push({ kind: 'file.remove', key: p, value: null })
      files.delete(p)
    },
    async mkdir() {},
    async readDir(dir) {
      const prefix = `${dir}/`
      return [...files.keys()].filter((k) => k.startsWith(prefix) && !k.slice(prefix.length).includes('/')).map((k) => k.slice(prefix.length))
    },
    async rename(from, to) {
      const c = files.get(from)
      if (c === undefined) throw new Error('ENOENT')
      files.delete(from)
      files.set(to, c)
      log.push({ kind: 'file.rename', key: `${from.replace(/\.tmp-[0-9a-f-]+$/, '.tmp')} -> ${to}`, value: null })
    },
  }
}

const tasks = [
  { id: 't1', description: 'Task one', depends_on: [], risk_level: 'LOW' },
  { id: 't2', description: 'Task two', depends_on: ['t1'], risk_level: 'MEDIUM' },
  { id: 't3', description: 'Task three', depends_on: ['t2'], risk_level: 'LOW' },
]

class Scripted implements ILLMClient {
  requests: unknown[] = []
  async *callChat(messages: ChatMessage[]): AsyncIterable<string> {
    this.requests.push({ via: 'callChat', messages })
    yield 'Continuing the approved plan.'
  }
  async callChatSync(messages: ChatMessage[]): Promise<string> {
    this.requests.push({ via: 'callChatSync', messages })
    return 'Continuing the approved plan.'
  }
  async callChatStructured(messages: ChatMessage[]): Promise<LLMStructuredResponse> {
    this.requests.push({ via: 'callChatStructured', messages })
    const sys = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n')
    if (sys.includes(' independent judgments')) {
      return { content: JSON.stringify({ riskLevel: 'LOW', riskReason: 'x', isTrivial: false, decomposedTasks: null, isReminderRequest: false, isBulkReminderRequest: false, isAbandonRequest: false, matchedPlanTemplate: null, needsMultiStepPlan: false }) }
    }
    if (sys.includes('drafting a multi-step plan')) {
      return { content: JSON.stringify({ reply: 'Here is the draft.', success_criteria: 'Ship it.', rationale: 'Because.', ready_for_approval: true, tasks }) }
    }
    if (sys.includes('reviewing a drafted plan')) return { content: JSON.stringify({ findings: [] }) }
    throw new Error('unexpected structured call')
  }
}

describe('plan flow snapshot (gate for the plans part)', () => {
  it('draft, stage, approve with edits, run a step, decline in another session: records and model requests', async () => {
    const log: Log = []
    const llm = new Scripted()
    const backend = recordingBackend(log)
    const assistant = new PersonalAssistant({
      llmClient: llm,
      memory: recordingMemory(log),
      fileTools: { backend, workspaceRoot: '/workspace' },
      shellTools: { backend, workspaceRoot: '/workspace', executeCommand: vi.fn() },
    })
    await assistant.enterPlanMode('s1')
    const staged = await assistant.turn('Looks good.', { sessionId: 's1' })
    const resumed = await assistant.turn('go', {
      sessionId: 's1',
      planApprovalId: staged.planApprovalId,
      planDecision: 'approve_with_edits',
      planEdits: { cancelTaskIds: ['t3'], editedTasks: [{ id: 't2', description: 'Task two, reworded' }] },
    })
    await assistant.enterPlanMode('s2')
    const staged2 = await assistant.turn('Looks good.', { sessionId: 's2' })
    const declined = await assistant.turn('no', { sessionId: 's2', planApprovalId: staged2.planApprovalId, planDecision: 'decline' })
    expect({
      staged: { status: staged.status, planApproval: staged.planApproval },
      resumed: { status: resumed.status, reply: resumed.reply, planStatus: resumed.planStatus },
      declined: { status: declined.status, reply: declined.reply },
      log,
      requests: llm.requests,
    }).toMatchSnapshot()
  })

  it('PlanService: create, draft record, stage, activate, run with failure and note, retry, cancel, edit, complete, abandon, files', async () => {
    const log: Log = []
    const backend = recordingBackend(log)
    const service = new PlanService(recordingMemory(log), { backend, workspaceRoot: '/ws' })
    const out: Record<string, unknown> = {}
    const draft = service.createDraftPlanRecord('project_planning')
    await service.savePlan('a/b', draft)
    const filled = { ...draft, successCriteria: 'Done.', tasks: [
      { id: 't1', description: 'One', depends_on: [], status: 'PENDING' as const, riskLevel: 'LOW' as const },
      { id: 't2', description: 'Two', depends_on: ['t1'], status: 'PENDING' as const },
      { id: 't3', description: 'Three', depends_on: ['t2'], status: 'PENDING' as const },
    ] }
    const staged = await service.stagePlanForApproval('a/b', filled)
    const active = await service.activatePlanRecord('a/b', staged)
    out.loadedAfterActivate = await service.loadActivePlan('a/b')
    out.loadedDraft = await service.loadPlanRecord('nobody')
    const failed = service.updatePlanFromRun(active, [{ id: 't1', status: 'COMPLETE' }, { id: 't2', status: 'FAILED' }, { id: 't3', status: 'RUNNING' }], { t2: 'did not do it' })
    await service.savePlan('a/b', failed)
    out.afterFail = failed
    out.stuckRun = planTasksForRun(failed.tasks)
    out.position = service.computePlanPosition(failed, failed.tasks)
    out.next = service.nextPendingTask(failed)
    out.pct = service.planCompletionPct(failed)
    out.match = service.matchTaskCancelAttempt('please cancel task t3', failed)
    const cancelled = await service.cancelPlanTask('a/b', failed, 't3')
    const edited = await service.editPlanTask('a/b', cancelled, 't2', 'Two again')
    out.pctAfterCancel = service.planCompletionPct(edited)
    out.summary = await service.saveAndSummarize('a/b', edited, [{ id: 't1', status: 'COMPLETE' }, { id: 't2', status: 'COMPLETE' }, { id: 't3', status: 'COMPLETE' }])
    await service.abandonPlan('a/b', (await service.loadPlanRecord('a/b'))!)
    out.afterAbandon = await service.loadActivePlan('a/b')
    // hand-edited bad file falls back to memory; legacy memory shape migrates
    await backend.writeTextFile('/ws/.buildaharness/plans/bad.plan.json', '{"tasks":[1]}')
    const mem = new InMemoryAdapter()
    await mem.set('plan:bad', { templateName: 'x', successCriteria: 'y', tasks: [], status: 'active', createdAt: 'c', updatedAt: 'u' })
    out.legacy = await new PlanService(mem, { backend, workspaceRoot: '/ws' }).loadPlanRecord('bad')
    expect({ out, log }).toMatchSnapshot()
  })
})

// Scenarios added before the drafting, approval and plan-question parts were extracted (recorded from the code before).

type DraftReply = string | Error
class ScriptedDrafts extends Scripted {
  constructor(private readonly drafts: DraftReply[]) { super() }
  async callChatStructured(messages: ChatMessage[]): Promise<LLMStructuredResponse> {
    const sys = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n')
    if (sys.includes('drafting a multi-step plan')) {
      this.requests.push({ via: 'callChatStructured', messages })
      const next = this.drafts.shift()
      if (next === undefined) throw new Error('no scripted draft left')
      if (next instanceof Error) throw next
      return { content: next }
    }
    return super.callChatStructured(messages)
  }
}
const draftJson = (over: Record<string, unknown> = {}) => JSON.stringify({ reply: 'Here is the draft.', success_criteria: 'Ship it.', rationale: 'Because.', ready_for_approval: false, tasks, ...over })

// Only the plan-related fields: the harness evidence of a continued turn carries random ids.
const slim = (r: Record<string, unknown>) => ({ status: r.status, reply: r.reply, reason: r.reason, planApprovalId: r.planApprovalId, planApproval: r.planApproval, planStatus: r.planStatus, pendingClarificationId: r.pendingClarificationId, questions: r.questions })
const slimAll = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, slim(v as Record<string, unknown>)]))
const draftRequests = (llm: Scripted) => (llm.requests as { messages: ChatMessage[] }[]).filter((r) => r.messages.some((m) => m.role === 'system' && m.content.includes('drafting a multi-step plan')))

function build(llm: ILLMClient, log: Log) {
  const backend = recordingBackend(log)
  return new PersonalAssistant({
    llmClient: llm,
    memory: recordingMemory(log),
    fileTools: { backend, workspaceRoot: '/workspace' },
    shellTools: { backend, workspaceRoot: '/workspace', executeCommand: vi.fn() },
  })
}

describe('plan drafting, approval and questions snapshot (gate for the drafting, approval and plan-question parts)', () => {
  it('drafting: prose replies (retry then give up), tolerant parse of fenced JSON, bad fields, nested question and answers, bad answer', async () => {
    const log: Log = []
    const llm = new ScriptedDrafts([
      'Sure, I will think about it.', 'Still prose.',
      '```json\n' + draftJson({ ready_for_approval: 'yes', tasks: [...tasks, { id: 'bad' }, 5] }) + '\n```',
      draftJson({ question: { id: 'q1', question: 'Which one?', options: [{ label: 'A' }, { label: 'B' }] }, ready_for_approval: true }),
      draftJson({ question: { id: 'q2', question: 'Too few?', options: [{ label: 'A' }] }, ready_for_approval: true }),
      draftJson({ reply: 'Pause.', question: { id: 'q3', question: 'Pick?', options: [{ label: 'X' }, { label: 'Y' }, { label: 'Z' }] } }),
      draftJson({ reply: 'After the answer.', ready_for_approval: true }),
    ])
    const assistant = build(llm, log)
    await assistant.enterPlanMode('d1')
    const out: Record<string, unknown> = {}
    out.prose = await assistant.turn('plan something', { sessionId: 'd1' })
    out.fenced = await assistant.turn('plan it again', { sessionId: 'd1' })
    out.question = await assistant.turn('go on', { sessionId: 'd1' })
    out.tooFewOptions = await assistant.turn('go on', { sessionId: 'd1' })
    const asked = await assistant.turn('tell me', { sessionId: 'd1' })
    out.asked = asked
    out.badAnswer = await assistant.turn('', { sessionId: 'd1', pendingClarificationId: asked.pendingClarificationId, clarificationAnswer: { answers: [{ questionId: 'other', kind: 'selected', selectedLabels: ['X'] }] } })
    out.noAnswer = await assistant.turn('', { sessionId: 'd1', pendingClarificationId: asked.pendingClarificationId })
    out.otherSession = await assistant.turn('', { sessionId: 'd2', pendingClarificationId: asked.pendingClarificationId, clarificationAnswer: { answers: [{ questionId: 'q3', kind: 'selected', selectedLabels: ['X'] }] } })
    out.answered = await assistant.turn('', { sessionId: 'd1', pendingClarificationId: asked.pendingClarificationId, clarificationAnswer: { answers: [{ questionId: 'q3', kind: 'selected', selectedLabels: ['X'] }] } })
    out.whileStaged = await assistant.turn('more drafting', { sessionId: 'd1' })
    out.cancel = await assistant.turn('cancel the plan drafting', { sessionId: 'd1' })
    expect({ out: slimAll(out), log, requests: draftRequests(llm) }).toMatchSnapshot()
  })

  it('draftPlanRevision directly: transport error, grounding context, empty tasks, missing fields', async () => {
    const out: Record<string, unknown> = {}
    const run = async (name: string, reply: DraftReply, grounding?: string) => {
      const llm = new ScriptedDrafts([reply, reply])
      let result: unknown
      try { result = await draftPlanRevision(llm, 'msg', [], '', '', 'm1', undefined, grounding) } catch (e) { result = { threw: String(e) } }
      out[name] = { result, requests: llm.requests }
    }
    await run('ok', draftJson(), 'file a says x')
    await run('transport', new Error('503'))
    await run('empty tasks', draftJson({ tasks: [] }))
    await run('no reply', JSON.stringify({ success_criteria: 'x', rationale: 'y', tasks }))
    await run('with draft state', draftJson({ ready_for_approval: true }))
    expect(out).toMatchSnapshot()
  })

  it('approval: trusted, garbage decision, no decision, stale id, unknown task id, empty edit, decline, edits ignored for plain approve', async () => {
    const log: Log = []
    const llm = new ScriptedDrafts([draftJson({ ready_for_approval: true }), draftJson({ ready_for_approval: true }), draftJson({ ready_for_approval: true })])
    const assistant = build(llm, log)
    const out: Record<string, unknown> = {}
    await assistant.enterPlanMode('a1')
    const s1 = await assistant.turn('Looks good.', { sessionId: 'a1' })
    out.noDecision = await assistant.turn('go', { sessionId: 'a1', planApprovalId: s1.planApprovalId })
    out.garbage = await assistant.turn('go', { sessionId: 'a1', planApprovalId: s1.planApprovalId, planDecision: 'sure' as never })
    out.stale = await assistant.turn('go', { sessionId: 'a1', planApprovalId: 'nope', planDecision: 'approve' })
    out.unknownTask = await assistant.turn('go', { sessionId: 'a1', planApprovalId: s1.planApprovalId, planDecision: 'approve_with_edits', planEdits: { cancelTaskIds: ['t1', 'zz'] } })
    out.emptyEdit = await assistant.turn('go', { sessionId: 'a1', planApprovalId: s1.planApprovalId, planDecision: 'approve_with_edits', planEdits: { editedTasks: [{ id: 't1', description: '  ' }] } })
    out.trusted = await assistant.turn('go', { sessionId: 'a1', planApprovalId: s1.planApprovalId, planDecision: 'approve_trusted' })
    await assistant.enterPlanMode('a2')
    const s2 = await assistant.turn('Looks good.', { sessionId: 'a2' })
    out.plainWithEdits = await assistant.turn('go', { sessionId: 'a2', planApprovalId: s2.planApprovalId, planDecision: 'approve', planEdits: { cancelTaskIds: ['t3'] } })
    expect({ out: slimAll(out), log, requests: draftRequests(llm) }).toMatchSnapshot()
  })

  it('plan questions: routing modes, stuck, set aside, nudge, stop note, state block, tasks for run', () => {
    const mk = (statuses: [string, boolean?, string?][]): PlanRecord => ({
      templateName: null, successCriteria: 'Ship it.', mode: 'active', executingOnPlan: true, updatedAt: 'u', rationale: 'r',
      tasks: statuses.map(([status, cancelled, statusNote], i) => ({ id: `t${i + 1}`, description: `Step ${i + 1}`, depends_on: [], status, ...(cancelled ? { cancelled } : {}), ...(statusNote ? { statusNote } : {}) })),
    }) as unknown as PlanRecord
    const healthy = mk([['COMPLETE'], ['PENDING'], ['RUNNING'], ['BLOCKED'], ['HUMAN_REQUIRED'], ['PENDING', true]])
    const stuck = mk([['COMPLETE'], ['FAILED', false, 'no output'], ['FAILED', true], ['PENDING']])
    const env = (v: string | undefined) => ({ AUDIT_PLAN_QUESTION_ROUTING: v })
    const out: Record<string, unknown> = {
      modes: ['', undefined, 'stuck', 'always', 'ON', ' 1 ', 'true', 'enabled', '0', 'False', 'off', 'no', 'disabled', 'garbage'].map((v) => planQuestionRoutingMode(env(v))),
      resume: ['', undefined, '0', 'off', 'x', 'ON'].map((v) => stuckPlanResumeEnabled({ AUDIT_STUCK_PLAN_RESUME: v })),
      stuckFlags: [isPlanStuck(healthy), isPlanStuck(stuck)],
      routing: (['off', 'stuck', 'always'] as const).flatMap((mode) => [healthy, stuck, null].flatMap((plan) => [true, false, undefined].map((q) => shouldRoutePlanQuestion({ mode, plan, isPlanQuestion: q })))),
      setAside: [true, false].flatMap((enabled) => [healthy, stuck, null].flatMap((plan) => [true, false, undefined].flatMap((q) => [true, false, undefined].map((c) => shouldSetAsideStuckPlan({ enabled, plan, isPlanQuestion: q, continuesPlan: c }))))),
      nudge: renderStuckPlanNudge(stuck),
      stopNone: renderPlanStopNote(stuck, undefined),
      stopOne: renderPlanStopNote(stuck, { t2: 'bad' }),
      stopMany: renderPlanStopNote(stuck, { t1: 'a', t2: 'b', t3: 'cancelled one', t4: 'c' }),
      stateHealthy: renderPlanStateBlock(healthy),
      stateStuck: renderPlanStateBlock(stuck),
      forRun: planTasksForRun(stuck.tasks),
    }
    expect(out).toMatchSnapshot()
  })
})
