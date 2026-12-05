// Differential gate for the assembly of the harness run options (step G, the option assembly moving onto the shared
// `harness_options` part). Every scenario builds the options a HarnessBridge hands to the harness (captured at the one call that
// receives them) under one set of flags and inputs, and snapshots: which keys exist, whether a key is present with the value
// undefined or absent, the plain values, the answers of the small hooks when called, and what the forwarding hooks put on the
// trace. The snapshots were taken from the code BEFORE the assembly moved; they must pass unchanged afterwards.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { InMemoryExperienceStore } from '@buildaharness/harness'
import { InMemoryAdapter } from '@buildaharness/runtime'
import type { ChatMessage, ChatOptions, ILLMClient, LLMStructuredResponse, ToolDefinition } from '@buildaharness/runtime'
import { HarnessBridge, type HarnessRunParams } from './harness-bridge.js'
import { PlanService } from './plan-service.js'
import { AssistantSession } from './assistant-session.js'
import type { PlanRecord } from './plan-store.js'
import type { TraceEvent } from './trace-events.js'
import { toHarnessTasks } from './task-mapping.js'

const captured: { params?: { options: () => Record<string, unknown> } } = {}
vi.mock('@buildaharness/runtime', async (importOriginal) => {
  const original = await importOriginal<typeof import('@buildaharness/runtime')>()
  return {
    ...original,
    runHarnessTurn: async (p: { options: () => Record<string, unknown> }) => {
      captured.params = p
      return { status: 'completed', result: {}, lastVerification: null, layerActivity: [] }
    },
  }
})

class NoopLLM implements ILLMClient {
  async *callChat(): AsyncIterable<string> { yield '' }
  async callChatSync(): Promise<string> { return '' }
  async callChatStructured(_m: ChatMessage[], _t?: ToolDefinition[], _o: ChatOptions = {}): Promise<LLMStructuredResponse> { return { content: '' } }
}

const classification = {
  riskLevel: 'LOW' as const, riskReason: 'test', requiresApproval: false, isTrivial: false, decomposedTasks: null,
  isReminderRequest: false, isBulkReminderRequest: false, isAbandonRequest: false, matchedPlanTemplate: null,
  needsMultiStepPlan: false, statesDurableFacts: [],
}
const plan = (executingOnPlan: boolean): PlanRecord => ({ templateName: null, successCriteria: 'Everything is done.', rationale: 'because', tasks: [], mode: 'active', executingOnPlan } as unknown as PlanRecord)
const taskList = () => toHarnessTasks([{ id: 'a', description: 'A', depends_on: [], riskLevel: 'LOW' }, { id: 'b', description: 'B', depends_on: ['a'], riskLevel: 'MEDIUM' }], 'LOW')
const proposer = () => ({ __harnessExecutionStatus: 'complete', output: 'ok' })

const ENV_KEYS = [
  'AUDIT_VERIFICATION', 'AUDIT_REVIEWER_PASS', 'AUDIT_CONTROL_STATE_GATE', 'AUDIT_EXPERIENCE_LEARNING', 'AUDIT_RETRY_FAILED_TASK', 'AUDIT_RETRY_SYSTEM_ERRORS',
  'AUDIT_SEMANTIC_CONSTRAINT_CHECK', 'HARNESS_TRAJECTORY_SUPERVISOR', 'AUDIT_SEMANTIC_CONTRADICTION', 'AUDIT_SEMANTIC_CHANGE_REVIEW', 'AUDIT_SEMANTIC_FAILURE_MATCH',
  'AUDIT_SEMANTIC_CRITERION_COVERAGE', 'AUDIT_SEMANTIC_TASK_COMPLETION', 'AUDIT_SEMANTIC_HYPOTHESES', 'AUDIT_REVIEWER_REVISION', 'AUDIT_HARNESS_TOKEN_BUDGET',
]
afterEach(() => { for (const k of ENV_KEYS) delete process.env[k] })

const jsonable = (v: unknown): unknown => JSON.parse(JSON.stringify(v, (_k, x) => (x instanceof Map ? [...x] : x instanceof Set ? [...x] : x === undefined ? '<undefined>' : x)))

async function describeOptions(env: Record<string, string>, extra: Partial<HarnessRunParams>, layerPolicyMode: 'static' | 'shadow' | 'adaptive' = 'static'): Promise<unknown> {
  for (const [k, v] of Object.entries(env)) process.env[k] = v
  const memory = new InMemoryAdapter()
  const checkpoints = new InMemoryAdapter({ scope: 'thread', namespace: 'checkpoints' })
  const trace: TraceEvent[] = []
  const session = new AssistantSession(memory, checkpoints, undefined, () => undefined, undefined, undefined, undefined)
  const bridge = new HarnessBridge(memory, new InMemoryExperienceStore(), checkpoints, new NoopLLM(), () => undefined, 5, new PlanService(memory), session, (e) => trace.push(e), 'enabled', layerPolicyMode)
  captured.params = undefined
  await bridge.run({ sessionId: 's1', userMessage: 'hello', facts: [], draftReply: 'draft', classification, initialTasks: [], activePlan: null, sources: undefined, onUsage: () => {}, ...extra })
  const options = captured.params!.options() as Record<string, unknown>
  const shape: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(options)) shape[key] = typeof value === 'function' ? 'function' : jsonable(value)
  const o = options as Record<string, (...a: unknown[]) => unknown>
  const answers = {
    hookEnabled: ['semantic_contradiction', 'change_review', 'failure_match', 'criterion_coverage'].map((l) => o.hookEnabled!(l)),
    changeReviewFacts: o.changeReviewFacts!(),
    isCheckableCriterion: [o.isCheckableCriterion!('The notes are saved'), o.isCheckableCriterion!('')],
    reevaluate: typeof o.reevaluateLayerPolicy === 'function' ? jsonable(o.reevaluateLayerPolicy({ failures: 2 })) : undefined,
    askUserKeyOrder: Object.keys(options),
  }
  o.onLayerActivity!({ layer: 'verification', fired: true, reason: 'checked' })
  if (typeof o.onSupervisorDirective === 'function') o.onSupervisorDirective({ action: 'CONTINUE', rationale: 'x'.repeat(300) })
  if (typeof o.askUser === 'function') o.askUser({ question: 'q'.repeat(300) })
  o.onUpdateChannelError!(new Error('channel down'))
  o.onTaskNotAccomplished!({ taskId: 'a', reason: 'did not do it' })
  return jsonable({ shape, answers, trace })
}

describe('harness run options assembly (snapshots from the code before the harness_options part)', () => {
  it('defaults with a proposer', async () => { expect(await describeOptions({}, { oneLoopProposer: proposer })).toMatchSnapshot() })
  it('no proposer and a plain turn', async () => { expect(await describeOptions({}, {})).toMatchSnapshot() })
  it('layers switched off and the supervisor off', async () => {
    expect(await describeOptions({ AUDIT_VERIFICATION: '0', AUDIT_REVIEWER_PASS: '0', AUDIT_CONTROL_STATE_GATE: '0', HARNESS_TRAJECTORY_SUPERVISOR: '0' }, { oneLoopProposer: proposer })).toMatchSnapshot()
  })
  it('semantic hooks switched off one by one', async () => {
    expect(await describeOptions({ AUDIT_SEMANTIC_CONTRADICTION: '0', AUDIT_SEMANTIC_CHANGE_REVIEW: '0', AUDIT_SEMANTIC_FAILURE_MATCH: '0', AUDIT_SEMANTIC_CRITERION_COVERAGE: '0', AUDIT_SEMANTIC_CONSTRAINT_CHECK: '0' }, { oneLoopProposer: proposer })).toMatchSnapshot()
  })
  it('experience learning and both retries on', async () => {
    expect(await describeOptions({ AUDIT_EXPERIENCE_LEARNING: '1', AUDIT_RETRY_FAILED_TASK: '1', AUDIT_RETRY_SYSTEM_ERRORS: '1' }, { oneLoopProposer: proposer })).toMatchSnapshot()
  })
  it('standing constraints with the semantic judge, with and without a proposer', async () => {
    const stated = { ...classification, statedConstraints: ['never use semicolons'] } as never
    expect(await describeOptions({}, { oneLoopProposer: proposer, classification: stated, onConstraintRevision: () => {} })).toMatchSnapshot('with proposer')
    expect(await describeOptions({}, { classification: stated, onConstraintRevision: () => {} })).toMatchSnapshot('without proposer')
  })
  it('hypotheses, reviewer revision and the token budget on', async () => {
    const under = { ...classification, isUnderdetermined: true } as never
    expect(await describeOptions({ AUDIT_SEMANTIC_HYPOTHESES: '1', AUDIT_REVIEWER_REVISION: '1', AUDIT_HARNESS_TOKEN_BUDGET: '1000' }, { oneLoopProposer: proposer, classification: under, onReviewerRevision: () => {}, onSemanticHypothesis: () => {}, tokensUsed: () => 7 })).toMatchSnapshot('on')
    expect(await describeOptions({ AUDIT_SEMANTIC_HYPOTHESES: '1', AUDIT_REVIEWER_REVISION: '1', AUDIT_HARNESS_TOKEN_BUDGET: '1000' }, { classification: under, tokensUsed: () => 7 })).toMatchSnapshot('on, no proposer')
  })
  it('an approved plan with the task-completion check on, and a plan not yet approved', async () => {
    expect(await describeOptions({ AUDIT_SEMANTIC_TASK_COMPLETION: '1' }, { oneLoopProposer: proposer, activePlan: plan(true), initialTasks: taskList() })).toMatchSnapshot('approved')
    expect(await describeOptions({ AUDIT_SEMANTIC_TASK_COMPLETION: '1' }, { oneLoopProposer: proposer, activePlan: plan(false), initialTasks: taskList() })).toMatchSnapshot('not approved')
  })
  it('adaptive policy, ask mode and a steering channel', async () => {
    expect(await describeOptions({}, { oneLoopProposer: proposer, askModeEnabled: true, updateChannel: { poll: async () => [] } as never, runInvestigation: (async () => ({})) as never }, 'adaptive')).toMatchSnapshot()
  })
})
