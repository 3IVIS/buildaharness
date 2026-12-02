import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest'
import type { ChatMessage, ILLMClient, LLMStructuredResponse, FsBackend, MemoryAdapter } from '@buildaharness/runtime'
import { InMemoryAdapter } from '@buildaharness/runtime'
import { PersonalAssistant } from './assistant.js'
import { PlanService } from './plan-service.js'
import { planTasksForRun } from './plan-question.js'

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
