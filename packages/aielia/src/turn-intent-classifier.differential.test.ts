// Differential regression gate for the intent classifier (step G, chat_loop step 11). Every scenario calls classifyTurnIntent
// with a recording scripted model and snapshots what is observable: every request (messages, schema, model, option keys), the
// classification returned, and the usage callbacks. The snapshots were taken from the code BEFORE the generic half moved into the
// shared `intent_classifier` part; they must pass unchanged afterwards.
import { describe, it, expect, afterEach } from 'vitest'
import type { ChatMessage, ChatOptions, ILLMClient, LLMStructuredResponse, TokenUsage, ToolDefinition } from '@buildaharness/runtime'
import { classifyTurnIntent, classificationForAuditRetry, type TurnIntentContext } from './turn-intent-classifier.js'
import { toTaskRiskLevel } from './task-mapping.js'

class RecordingLLM implements ILLMClient {
  readonly log: unknown[] = []
  private i = 0
  constructor(private readonly steps: Array<string | Error>) {}
  async *callChat(): AsyncIterable<string> { yield '' }
  async callChatSync(): Promise<string> { return '' }
  async callChatStructured(messages: ChatMessage[], tools?: ToolDefinition[], options: ChatOptions = {}): Promise<LLMStructuredResponse> {
    options.onUsage?.({ inputTokens: 3, outputTokens: 4 } as TokenUsage)
    this.log.push({
      messages: structuredClone(messages),
      tools: tools?.map((t) => t.name),
      options: Object.keys(options).filter((k) => options[k as keyof ChatOptions] !== undefined).sort(),
      model: options.model,
      structuredOutput: structuredClone(options.structuredOutput),
    })
    const step = this.steps[this.i++]
    if (step === undefined) throw new Error('script exhausted')
    if (step instanceof Error) throw step
    return { content: step }
  }
}

const valid = (overrides: Record<string, unknown> = {}): string =>
  JSON.stringify({
    riskLevel: 'LOW', riskReason: 'Conversational.', isTrivial: true, decomposedTasks: [], isReminderRequest: false, isBulkReminderRequest: false,
    isAbandonRequest: false, isPlanQuestion: false, isUnderdetermined: false, matchedPlanTemplate: null, needsMultiStepPlan: false, statesDurableFacts: [],
    needsGrounding: false, ambiguity: 'none', userPosture: 'informational', pushbackOnPriorTurn: false, statesConstraint: false, ...overrides,
  })

const task = (id: string, deps: string[] = [], riskLevel = 'LOW') => ({ id, description: `do ${id}`, depends_on: deps, riskLevel })
const fact = (o: Record<string, unknown> = {}) => ({ text: 'the user lives in Austin', durable: true, confidence: 'high', category: 'location', containsSecret: false, looksLikeInstruction: false, ...o })

interface Case { name: string; message: string; steps: Array<string | Error>; context?: TurnIntentContext; model?: string; env?: Record<string, string>; noUsage?: boolean }

const cases: Case[] = [
  { name: 'plain LOW trivial', message: 'What timezone is Tokyo in?', steps: [valid()] },
  { name: 'HIGH risk needs approval', message: 'Delete everything', steps: [valid({ riskLevel: 'HIGH', riskReason: 'Irreversible', isTrivial: true })], model: 'm-1' },
  { name: 'bulk reminder', message: 'remind me every day', steps: [valid({ riskLevel: 'MEDIUM', isReminderRequest: true, isBulkReminderRequest: true })] },
  { name: 'bulk without reminder is dropped', message: 'x', steps: [valid({ isReminderRequest: false, isBulkReminderRequest: true })] },
  { name: 'fenced json with prose', message: 'hi', steps: ['Sure!\n```json\n' + valid({ needsGrounding: true }) + '\n```\nDone.'] },
  { name: 'empty riskReason gets default', message: 'hi', steps: [valid({ riskReason: '   ' })] },
  { name: 'active plan: abandon', message: 'scrap the plan', steps: [valid({ isAbandonRequest: true, isPlanQuestion: true, continuesPlan: true })], context: { hasActivePlan: true } },
  { name: 'active plan: question', message: 'where are we', steps: [valid({ isPlanQuestion: true, continuesPlan: false, matchedPlanTemplate: 'x', needsMultiStepPlan: true })], context: { hasActivePlan: true } },
  { name: 'no plan: abandon and plan question ignored', message: 'x', steps: [valid({ isAbandonRequest: true, isPlanQuestion: true, continuesPlan: true })] },
  { name: 'no plan: unknown template name dropped, multi-step kept', message: 'x', steps: [valid({ matchedPlanTemplate: 'not-a-template', needsMultiStepPlan: true })] },
  { name: 'underdetermined', message: 'why did it fail', steps: [valid({ isUnderdetermined: true, ambiguity: 'high', userPosture: 'corrective', pushbackOnPriorTurn: true })] },
  { name: 'bad ambiguity and posture degrade', message: 'x', steps: [valid({ ambiguity: 'weird', userPosture: 7, needsGrounding: 'yes', pushbackOnPriorTurn: 'true' })] },
  { name: 'decomposed tasks kept', message: 'a then b', steps: [valid({ decomposedTasks: [task('1'), task('2', ['1'], 'HIGH')] })] },
  { name: 'decomposed: dangling, duplicate and self dependencies', message: 'x', steps: [valid({ decomposedTasks: [task('1', ['9', '1']), task('1'), task('2', ['2', '1', '1'])] })] },
  { name: 'decomposed: cycle falls back to listed order', message: 'x', steps: [valid({ decomposedTasks: [task('a', ['b']), task('b', ['c']), task('c', ['a'])] })] },
  { name: 'decomposed: one valid task is not a decomposition; malformed entries dropped', message: 'x', steps: [valid({ decomposedTasks: [task('1'), { id: 2 }, { id: '3', description: 'd', depends_on: 'no', riskLevel: 'LOW' }] })] },
  { name: 'facts: valid and malformed entries', message: 'I live in Austin', steps: [valid({ statesDurableFacts: [fact({ key: 'home_city', evidence: 'I live in Austin', redactedText: 't' }), { text: '' }, fact({ category: 'weird' }), fact({ confidence: 'sure' }), 'x', fact({ key: 5 })] })] },
  { name: 'constraints: stated, lasting and clipped', message: 'never use tabs, short answers', steps: [valid({ statesConstraint: true, statedConstraints: ['Do not use tabs', '  ', 'Keep it short', 7, 'c', 'd', 'e'], lastingConstraints: [1, 1, 0, 3, 9, 2.5, 'x'] })] },
  { name: 'constraints: stated ignored without the flag', message: 'x', steps: [valid({ statesConstraint: false, statedConstraints: ['a'], lastingConstraints: [1] })] },
  { name: 'standing constraints shown, lifted indices checked', message: 'tabs are fine now', steps: [valid({ liftedConstraints: [1, 1, 2, 3, 0, -1] })], context: { hasActivePlan: false, standingConstraints: ['Do not use tabs', 'Keep it short'] } },
  { name: 'known fact keys shown', message: 'I moved to Berlin', steps: [valid({ statesDurableFacts: [fact({ key: 'home_city', text: 'the user lives in Berlin' })] })], context: { hasActivePlan: false, knownFactKeys: [{ key: 'home_city', text: 'the user lives in Austin' }, { key: 'editor', text: 'uses vim' }] } },
  { name: 'standing constraints and known keys together with a plan', message: 'x', steps: [valid()], context: { hasActivePlan: true, standingConstraints: ['One'], knownFactKeys: [{ key: 'k', text: 't' }] } },
  { name: 'budgeted render off: the old durable clause', message: 'x', steps: [valid()], env: { AUDIT_MEMORY_BUDGETED_RENDER: '0' } },
  { name: 'code plan templates on: longer template list', message: 'x', steps: [valid()], env: { AUDIT_CODE_PLAN_TEMPLATES: '1' } },
  { name: 'no usage callback', message: 'x', steps: [valid()], noUsage: true },
  // Failures: every kind falls back to the UNKNOWN gate.
  { name: 'fail: model throws', message: 'x', steps: [new Error('proxy unreachable')] },
  { name: 'fail: spawn error is explained', message: 'x', steps: [Object.assign(new Error('spawn claude ENOENT'), { code: 'ENOENT', syscall: 'spawn claude' })] },
  { name: 'fail: no json', message: 'x', steps: ['I cannot do that.'] },
  { name: 'fail: invalid risk level', message: 'x', steps: [valid({ riskLevel: 'EXTREME' })] },
  { name: 'fail: riskLevel UNKNOWN from the model is refused', message: 'x', steps: [valid({ riskLevel: 'UNKNOWN' })] },
  { name: 'fail: missing required boolean', message: 'x', steps: [valid({ isTrivial: undefined })] },
  { name: 'fail: matchedPlanTemplate wrong type', message: 'x', steps: [valid({ matchedPlanTemplate: 4 })] },
  { name: 'fail: array instead of object', message: 'x', steps: ['[1,2]'] },
  { name: 'fail: null json', message: 'x', steps: ['null'] },
]

const touched = ['AUDIT_MEMORY_BUDGETED_RENDER', 'AUDIT_CODE_PLAN_TEMPLATES']
const saved: Record<string, string | undefined> = Object.fromEntries(touched.map((k) => [k, process.env[k]]))
afterEach(() => {
  for (const k of touched) {
    if (saved[k] === undefined) delete process.env[k]
    else process.env[k] = saved[k]
  }
})

describe('intent classifier differential snapshots', () => {
  for (const c of cases) {
    it(c.name, async () => {
      for (const [k, v] of Object.entries(c.env ?? {})) process.env[k] = v
      const llm = new RecordingLLM(c.steps)
      const usage: unknown[] = []
      const result = await classifyTurnIntent(c.message, llm, c.context ?? { hasActivePlan: false }, c.model, c.noUsage ? undefined : (u) => usage.push(u))
      const body = { requests: llm.log, usage, result }
      expect(JSON.stringify(body, (_k, v) => (v === undefined ? '__undefined__' : v), 1)).toMatchSnapshot()
    })
  }

  it('the audit-retry classification keeps only risk and grounding', async () => {
    const llm = new RecordingLLM([valid({ riskLevel: 'HIGH', needsGrounding: true, statesConstraint: true, statedConstraints: ['a'], decomposedTasks: [task('1'), task('2')], isReminderRequest: true })])
    const prior = await classifyTurnIntent('x', llm, { hasActivePlan: false })
    expect(JSON.stringify({ prior, retry: classificationForAuditRetry(prior), again: classificationForAuditRetry(classificationForAuditRetry(prior)) }, null, 1)).toMatchSnapshot()
  })

  it('maps every risk level the harness knows', () => {
    expect(JSON.stringify((['LOW', 'MEDIUM', 'HIGH', 'UNKNOWN'] as const).map((r) => [r, toTaskRiskLevel(r)]))).toMatchSnapshot()
  })
})
