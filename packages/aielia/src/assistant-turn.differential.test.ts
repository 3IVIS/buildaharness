// Differential regression gate for the turn order (step G, chat_loop step 10, the turn sequencer). Every scenario drives
// PersonalAssistant.turn() (so runTurn and its wrapper) with a recording scripted model and snapshots everything observable:
// each model call (kind, messages, option keys), the result, the streamed tokens, tool steps, progress events, trace events,
// debug-log lines and every write to memory in order. The snapshots were taken from the code BEFORE the stage order of runTurn
// was expressed as data run by the shared `turn_sequencer` part; they must pass unchanged afterwards. Random ids and dates are
// replaced by stable tokens; nothing else is normalised.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { InMemoryAdapter } from '@buildaharness/runtime'
import type { ChatMessage, ChatOptions, FsBackend, ILLMClient, LLMStructuredResponse, ToolDefinition } from '@buildaharness/runtime'
import { PersonalAssistant, type PersonalAssistantOptions, type TurnOptions } from './assistant.js'
import { createScriptedLLMClient } from './scripted-llm-client.js'
import { LiveSteeringChannel } from './live-steering-channel.js'
import type { AssistantProgress } from './assistant-types.js'

/** Memory that records every write, in order. */
class RecordingMemory extends InMemoryAdapter {
  readonly writes: unknown[] = []
  async set(key: string, value: unknown, mode?: string): Promise<void> {
    this.writes.push({ key, value: structuredClone(value), mode })
    return super.set(key, value, mode as never)
  }
}

interface Rig {
  llm: ILLMClient
  calls: unknown[]
}

/** Wraps the scripted client: logs every call, can make the classifier fail, passes the rest through unchanged. */
function recordingClient(inner: ILLMClient, opts: { failClassifier?: boolean; failStreamFrom?: number } = {}): Rig {
  const calls: unknown[] = []
  let streams = 0
  const kindOf = (messages: ChatMessage[]): string => {
    const system = messages.find((m) => m.role === 'system')?.content ?? ''
    if (system.includes(' independent judgments')) return 'classify'
    return 'other'
  }
  const llm: ILLMClient = {
    async *callChat(messages: ChatMessage[], options?: ChatOptions) {
      streams++
      if (opts.failStreamFrom !== undefined && streams >= opts.failStreamFrom) throw new Error('model unreachable')
      calls.push({ method: 'callChat', messages: structuredClone(messages), options: Object.keys(options ?? {}).sort() })
      yield* inner.callChat(messages, options)
    },
    async callChatSync(messages: ChatMessage[], options?: ChatOptions) {
      calls.push({ method: 'callChatSync', messages: structuredClone(messages), options: Object.keys(options ?? {}).sort() })
      return inner.callChatSync(messages, options)
    },
    async callChatStructured(messages: ChatMessage[], tools?: ToolDefinition[], options?: ChatOptions): Promise<LLMStructuredResponse> {
      const kind = kindOf(messages)
      // The classifier's own prompt is pinned by its differential test; here only that it was asked, and what.
      const shown = kind === 'classify' ? messages.map((m) => (m.role === 'system' ? { ...m, content: `<classifier prompt, ${m.content.length} chars; tail: ${m.content.slice(-160)}>` } : m)) : messages
      calls.push({ method: 'callChatStructured', kind, messages: structuredClone(shown), tools: tools?.map((t) => t.name), options: Object.keys(options ?? {}).filter((k) => (options as Record<string, unknown>)[k] !== undefined).sort() })
      if (kind === 'classify' && opts.failClassifier) throw new Error('classifier unreachable')
      options?.onUsage?.({ inputTokens: 10, outputTokens: 5 })
      return inner.callChatStructured(messages, tools, options)
    },
  }
  return { llm, calls }
}

function fakeBackend(files: Record<string, string> = {}): FsBackend & { files: Map<string, string> } {
  const map = new Map<string, string>(Object.entries(files))
  return {
    files: map,
    async readTextFile(path) { return map.get(path) },
    async writeTextFile(path, contents) { map.set(path, contents) },
    async removeFile(path) { map.delete(path) },
    async mkdir() {},
    async readDir() { return [] },
    async rename(from, to) { const c = map.get(from); if (c === undefined) throw new Error('ENOENT'); map.delete(from); map.set(to, c) },
  }
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g
const DATE = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z/g
function norm(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value, (_k, v) => (v === undefined ? '__undefined__' : v)).replace(UUID, '<uuid>').replace(DATE, '<date>'))
}

let uuid = 0
// R4: format v2 is the default; these snapshots were recorded with the v1 undo-log bytes, so the operator pin 0 keeps them (the only change here).
let savedFormatPin: string | undefined
beforeEach(() => {
  savedFormatPin = process.env.ASSISTANT_SHARED_APPROVAL_FORMAT
  process.env.ASSISTANT_SHARED_APPROVAL_FORMAT = '0'
  uuid = 0
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-03-01T00:00:00.000Z'))
  vi.spyOn(globalThis.crypto, 'randomUUID').mockImplementation(() => `id-${++uuid}` as `${string}-${string}-${string}-${string}-${string}`)
})
afterEach(() => {
  if (savedFormatPin === undefined) delete process.env.ASSISTANT_SHARED_APPROVAL_FORMAT
  else process.env.ASSISTANT_SHARED_APPROVAL_FORMAT = savedFormatPin
  vi.useRealTimers(); vi.restoreAllMocks()
})

interface Harness {
  assistant: PersonalAssistant
  memory: RecordingMemory
  backend: ReturnType<typeof fakeBackend>
  rig: Rig
  trace: unknown[]
  debug: unknown[]
  turns: unknown[]
  run(message: string, options?: TurnOptions): Promise<Awaited<ReturnType<PersonalAssistant['turn']>>>
}

interface Setup {
  responses?: Array<string | LLMStructuredResponse>
  streamChunks?: string[]
  classify?: (message: string) => Record<string, unknown> | undefined
  sideResponses?: Array<[string, string]>
  failClassifier?: boolean
  failStreamFrom?: number
  options?: Partial<PersonalAssistantOptions>
  files?: Record<string, string>
  /** Offer the file tools, so the turn runs a tool loop. Without them the draft is one streamed answer. */
  tools?: boolean
}

function harness(setup: Setup = {}): Harness {
  const memory = new RecordingMemory()
  const backend = fakeBackend(setup.files)
  const rig = recordingClient(createScriptedLLMClient({ responses: setup.responses, streamChunks: setup.streamChunks, classify: setup.classify, sideResponses: setup.sideResponses }), { failClassifier: setup.failClassifier, failStreamFrom: setup.failStreamFrom })
  const trace: unknown[] = []
  const debug: unknown[] = []
  const assistant = new PersonalAssistant({
    llmClient: rig.llm,
    memory,
    ...(setup.tools ? { fileTools: { backend, workspaceRoot: '/ws' } } : {}),
    onTrace: (e) => trace.push(e),
    onDebugLog: (e) => debug.push(e),
    ...setup.options,
  })
  const turns: unknown[] = []
  return {
    assistant, memory, backend, rig, trace, debug, turns,
    async run(message, options = {}) {
      const tokens: string[] = []
      const steps: unknown[] = []
      const progress: AssistantProgress[] = []
      let result: unknown
      let error: string | undefined
      try {
        result = await assistant.turn(message, { onToken: (t) => tokens.push(t), onToolStep: (s) => steps.push(s), onProgress: (p) => progress.push(p), ...options })
      } catch (err) {
        error = err instanceof Error ? err.message : String(err)
      }
      turns.push({ message, options: Object.keys(options).sort(), result, error, tokens, steps, progress })
      return result as Awaited<ReturnType<PersonalAssistant['turn']>>
    },
  }
}

function snap(name: string, h: Harness): void {
  const body = norm({ turns: h.turns, model: h.rig.calls, trace: h.trace, debug: h.debug, memory: h.memory.writes, files: [...h.backend.files.entries()] })
  expect(JSON.stringify(body, null, 1)).toMatchSnapshot(name)
}

const call = (id: string, name: string, input: Record<string, unknown>) => ({ id, name, input })
const tools = (...calls: ReturnType<typeof call>[]): LLMStructuredResponse => ({ content: '', toolCalls: calls })

const PLAN_MESSAGE = 'Plan and launch the Q3 onboarding redesign project, then build the rollout schedule and deliver the milestone roadmap.'
const TASKS = Array.from({ length: 4 }, (_, i) => ({ id: `step-${i + 1}`, description: `Step ${i + 1}`, depends_on: i > 0 ? [`step-${i}`] : [] }))
const planDraft = (ready: boolean): LLMStructuredResponse => ({
  content: JSON.stringify({
    reply: 'Here is the redesign plan.', success_criteria: 'The Q3 onboarding redesign ships.', rationale: 'Sequenced steps de-risk the rollout.', ready_for_approval: ready,
    tasks: [
      { id: 'scope_definition', description: 'Define the Q3 redesign scope', depends_on: [], risk_level: 'MEDIUM' },
      { id: 'work_breakdown', description: 'Break down the redesign work', depends_on: ['scope_definition'], risk_level: 'MEDIUM' },
      { id: 'resource_planning', description: 'Plan redesign resources', depends_on: ['work_breakdown'], risk_level: 'MEDIUM' },
      { id: 'kickoff', description: 'Kick off the redesign', depends_on: ['resource_planning'], risk_level: 'LOW' },
    ],
  }),
})
const verify = (): LLMStructuredResponse => ({ content: JSON.stringify({ findings: [] }) })

describe('turn order differential snapshots', () => {
  it('a plain answer with no tools: draft streamed, harness bookkeeping after', async () => {
    const h = harness({ streamChunks: ['Tokyo is ', 'in JST.'] })
    await h.run('Tell me about time zones in Japan and why they matter.')
    snap('plain answer', h)
  })

  it('a trivial question skips the harness', async () => {
    const h = harness({ streamChunks: ['JST.'], classify: () => ({ isTrivial: true, statesDurableFacts: [{ text: 'the user lives in Tokyo', durable: true, confidence: 'high', category: 'location', containsSecret: false, looksLikeInstruction: false }] }) })
    await h.run('What timezone is Tokyo in? I live there.')
    await h.run('Where do I live?')
    snap('trivial', h)
  })

  it('a tool turn under the one-loop proposer (harness bridge driving)', async () => {
    const h = harness({ tools: true, files: { '/ws/a.txt': 'alpha' }, responses: [tools(call('t1', 'read_file', { path: 'a.txt' })), 'The file says alpha.'] })
    await h.run('What does a.txt say?')
    snap('tool turn one-loop', h)
  })

  it('a tool turn with the one-loop rewire off (tool loop first, harness bookkeeping after)', async () => {
    const h = harness({ tools: true, files: { '/ws/a.txt': 'alpha' }, options: { oneLoopMode: 'disabled' }, responses: [tools(call('t1', 'read_file', { path: 'a.txt' })), 'The file says alpha.'] })
    await h.run('What does a.txt say?')
    snap('tool turn loop off', h)
  })

  it('a staged write pauses for approval; approving resumes it by id', async () => {
    const h = harness({ tools: true, responses: [tools(call('t1', 'write_file', { path: 'summary.md', content: 'staged' })), 'Done, written.'] })
    const staged = await h.run('Write a summary to summary.md')
    await h.run('Yes, go ahead.', { approved: true, pendingActionId: staged.pendingActionId })
    snap('approval resume', h)
  })

  it('a staged write that is declined', async () => {
    const h = harness({ tools: true, responses: [tools(call('t1', 'write_file', { path: 'summary.md', content: 'staged' })), 'Understood, I did not write it.'] })
    const staged = await h.run('Write a summary to summary.md')
    await h.run('No.', { approved: false, pendingActionId: staged.pendingActionId })
    snap('approval declined', h)
  })

  it('a staged write with the one-loop rewire off', async () => {
    const h = harness({ tools: true, options: { oneLoopMode: 'disabled' }, responses: [tools(call('t1', 'write_file', { path: 'summary.md', content: 'staged' })), 'Done, written.'] })
    const staged = await h.run('Write a summary to summary.md')
    await h.run('Yes.', { approved: true, pendingActionId: staged.pendingActionId })
    snap('approval resume loop off', h)
  })

  it('skipping permissions applies a staged write at once', async () => {
    const h = harness({ tools: true, options: { dangerouslySkipPermissions: true }, responses: [tools(call('t1', 'write_file', { path: 'summary.md', content: 'staged' })), 'Written.'] })
    await h.run('Write a summary to summary.md')
    snap('skip permissions', h)
  })

  it('a message-level gate for a HIGH-risk request, then the approved re-run', async () => {
    const h = harness({ streamChunks: ['Sent.'], classify: () => ({ riskLevel: 'HIGH', riskReason: 'Sends a message on the user\'s behalf' }) })
    await h.run('Send the quarterly report to the whole team now.')
    await h.run('Send the quarterly report to the whole team now.', { approved: true })
    snap('message gate', h)
  })

  it('a HIGH-risk request the scope check finds under-determined asks a question first', async () => {
    const h = harness({ classify: () => ({ riskLevel: 'HIGH', riskReason: 'Sends a message' }), sideResponses: [['You decide whether a user', '{"ambiguous":true,"question":"Send what, and to whom?"}']] })
    await h.run('Send it to him.')
    await h.run('The report to Sam.')
    snap('needs question', h)
  })

  it('a failed classification falls back to the UNKNOWN gate', async () => {
    const h = harness({ failClassifier: true, streamChunks: ['ok'] })
    await h.run('Summarise my notes please.')
    await h.run('Summarise my notes please.', { approved: true })
    snap('classifier failure', h)
  })

  it('a medium-risk reminder with no tool loop stores a reminder record', async () => {
    const h = harness({ classify: () => ({ riskLevel: 'MEDIUM', isReminderRequest: true }), streamChunks: ['Reminder noted.'] })
    await h.run('Remind me to call Sam tomorrow.')
    snap('reminder', h)
  })

  it('a decomposed request answers once', async () => {
    const prev = process.env.AUDIT_DECOMPOSITION
    process.env.AUDIT_DECOMPOSITION = '1'
    try {
      const h = harness({ streamChunks: ['Both done.'], classify: () => ({ decomposedTasks: [{ id: 'a', description: 'the login tests: rerun', depends_on: [], riskLevel: 'LOW' }, { id: 'b', description: 'the report: update', depends_on: ['a'], riskLevel: 'MEDIUM' }] }) })
      await h.run('Rerun the login tests, then update the report.')
      snap('decomposed', h)
    } finally {
      if (prev === undefined) delete process.env.AUDIT_DECOMPOSITION
      else process.env.AUDIT_DECOMPOSITION = prev
    }
  })

  it('a stated constraint is remembered and shown to the model on the next turn; the next message can lift it', async () => {
    const h = harness({
      streamChunks: ['Understood.'],
      classify: (m) => (m.includes('never use tabs') ? { statesConstraint: true, statedConstraints: ['Do not use tabs'], lastingConstraints: [1] } : m.includes('tabs are fine') ? { liftedConstraints: [1] } : undefined),
    })
    await h.run('From now on never use tabs in code.')
    await h.run('Show me a code sample.')
    await h.run('Actually tabs are fine now.')
    await h.run('Show me another code sample.')
    snap('constraints', h)
  })

  it('facts the user states are shown on the next turn', async () => {
    const h = harness({
      streamChunks: ['Nice to meet you.'],
      classify: (m) => (m.includes('Priya') ? { statesDurableFacts: [{ text: 'the user is named Priya', durable: true, confidence: 'high', category: 'identity', containsSecret: false, looksLikeInstruction: false }] } : undefined),
    })
    await h.run('Hi, my name is Priya and I am planning a longer project.')
    await h.run('What should I work on first?')
    snap('facts', h)
  })

  it('plan mode: a template match drafts a plan for approval, approval runs it, a question about it is answered from its state', async () => {
    const h = harness({
      options: { planMode: 'gated' },
      classify: (m) => (m === PLAN_MESSAGE ? { decomposedTasks: TASKS, matchedPlanTemplate: 'project_planning' } : m.includes('where does the plan stand') ? { isPlanQuestion: true } : undefined),
      responses: [planDraft(true), verify(), 'All set.', 'The plan is on its first step.'],
      streamChunks: ['Working on it.'],
    })
    const staged = await h.run(PLAN_MESSAGE, { sessionId: 'plan-session' })
    await h.run('approve it', { sessionId: 'plan-session', planApprovalId: staged.planApprovalId, planDecision: 'approve' })
    await h.run('where does the plan stand?', { sessionId: 'plan-session' })
    snap('plan mode', h)
  })

  it('plan mode: a task can be cancelled by name before the message is classified (lexical task-cancel on)', async () => {
    const prev = process.env.ASSISTANT_LEXICAL_ON
    process.env.ASSISTANT_LEXICAL_ON = 'task-cancel'
    try {
      const h = harness({
        options: { planMode: 'gated' },
        classify: (m) => (m === PLAN_MESSAGE ? { decomposedTasks: TASKS, matchedPlanTemplate: 'project_planning' } : undefined),
        responses: [planDraft(true), verify(), 'All set.'],
        streamChunks: ['Working on it.'],
      })
      const staged = await h.run(PLAN_MESSAGE, { sessionId: 'plan-session' })
      await h.run('approve it', { sessionId: 'plan-session', planApprovalId: staged.planApprovalId, planDecision: 'approve' })
      await h.run('skip the kickoff task', { sessionId: 'plan-session' })
      snap('plan cancel bypass', h)
    } finally {
      if (prev === undefined) delete process.env.ASSISTANT_LEXICAL_ON
      else process.env.ASSISTANT_LEXICAL_ON = prev
    }
  })

  it('a stale resume id of each kind ends the turn with the answer that kind gives', async () => {
    const h = harness({ streamChunks: ['Hello.'], tools: true })
    await h.run('Yes.', { approved: true, pendingActionId: 'no-such-action' })
    await h.run('Blue.', { pendingClarificationId: 'no-such-question', clarificationAnswer: 'Blue.' as never })
    await h.run('Approve.', { planApprovalId: 'no-such-plan', planDecision: 'approve' })
    snap('stale resume ids', h)
  })

  it('plan mode: a decline lets the message through as an ordinary turn', async () => {
    const h = harness({
      options: { planMode: 'gated' },
      classify: (m) => (m === PLAN_MESSAGE ? { decomposedTasks: TASKS, matchedPlanTemplate: 'project_planning' } : undefined),
      responses: [planDraft(true), verify()],
      streamChunks: ['Fine, no plan.'],
    })
    const staged = await h.run(PLAN_MESSAGE, { sessionId: 'plan-session' })
    await h.run('no thanks', { sessionId: 'plan-session', planApprovalId: staged.planApprovalId, planDecision: 'decline' })
    snap('plan declined', h)
  })

  it('a stuck-plan message that does not continue the plan is answered on its own', async () => {
    const h = harness({
      options: { planMode: 'gated' },
      classify: (m) => (m === PLAN_MESSAGE ? { decomposedTasks: TASKS, matchedPlanTemplate: 'project_planning' } : m.includes('weather') ? { continuesPlan: false } : undefined),
      responses: [planDraft(true), verify(), 'Plan step done.'],
      streamChunks: ['It is sunny.'],
    })
    const staged = await h.run(PLAN_MESSAGE, { sessionId: 'plan-session' })
    await h.run('approve', { sessionId: 'plan-session', planApprovalId: staged.planApprovalId, planDecision: 'approve' })
    await h.run('what is the weather like?', { sessionId: 'plan-session' })
    snap('plan aside', h)
  })

  it('steering: the goal tree is selected before the turn and the thread resolved after the trivial exit', async () => {
    const h = harness({ streamChunks: ['Working.'], options: { goalGraphSuggestMode: 'disabled' } })
    const channel = new LiveSteeringChannel()
    await h.run('Draft the launch announcement and a schedule for the week.', { sessionId: 'steer', steeringChannel: channel })
    await h.run('Also remember to book the room.', { sessionId: 'steer', steeringChannel: channel })
    snap('steering', h)
  })

  it('steering: a queued message is put back on the channel when the harness run ends', async () => {
    const h = harness({ streamChunks: ['Working.'] })
    const channel = new LiveSteeringChannel()
    channel.enqueue('also check the budget')
    await h.run('Draft the launch announcement and a schedule for the week.', { sessionId: 'steer2', steeringChannel: channel })
    snap('steering queued', h)
  })

  it('an audit retry reuses the classification of the turn it corrects and carries on the same thread', async () => {
    const h = harness({ streamChunks: ['Working on it.'], options: { replyAudit: true }, sideResponses: [['You audit one reply of a coding assistant', '{"claimsUnrecordedWork": true, "promisesWorkNotDone": false, "unverifiedOutsideFacts": false, "contradictsCommandOutput": false, "contradictsRecordedWork": false, "leaksSelfCorrection": false}']] })
    await h.run('Tell me what you did to the notes folder.', { sessionId: 'audit' })
    snap('audit retry', h)
  })

  it('a reply audit that finds nothing leaves the turn alone', async () => {
    const h = harness({ streamChunks: ['Here is the summary.'], options: { replyAudit: true }, sideResponses: [['You audit one reply of a coding assistant', '{"claimsUnrecordedWork": false, "promisesWorkNotDone": false, "unverifiedOutsideFacts": false, "contradictsCommandOutput": false, "contradictsRecordedWork": false, "leaksSelfCorrection": false}'], ['You check whether a short reply', '{"respondsToMessage": true}']] })
    await h.run('Summarise the meeting notes for me please.')
    snap('audit clean', h)
  })

  it('a stop before the turn starts is a cancelled result', async () => {
    const h = harness({ streamChunks: ['never'] })
    const stop = new AbortController()
    stop.abort()
    await h.run('Anything at all, long enough to classify.', { signal: stop.signal })
    snap('stopped', h)
  })

  it('the spend cap refuses a turn before any model call', async () => {
    const h = harness({ streamChunks: ['one'], options: { spendCap: { sessionCallLimit: 1 } } })
    await h.run('First message that is long enough to count.')
    await h.run('Second message that is long enough to count.')
    snap('spend cap', h)
  })

  // The wrapper pins below (step G, the `turn()` wrapper moving onto a shared guard): the spend check, the abort race, the audit retry and the usage totals.
  const FLAGGED = '{"claimsUnrecordedWork": true, "promisesWorkNotDone": false, "unverifiedOutsideFacts": false, "contradictsCommandOutput": false, "contradictsRecordedWork": false, "leaksSelfCorrection": false}'
  const PROMISED = '{"claimsUnrecordedWork": false, "promisesWorkNotDone": true, "unverifiedOutsideFacts": false, "contradictsCommandOutput": false, "contradictsRecordedWork": false, "leaksSelfCorrection": false}'
  const settle = async (): Promise<void> => { for (let i = 0; i < 5; i++) await new Promise<void>((r) => setTimeout(r, 0)) }

  it('the spend cap by cost refuses the next turn, and the refusal carries the cost reason', async () => {
    const h = harness({ streamChunks: ['one'], options: { spendCap: { sessionCostLimitUsd: 0.0000001 } }, classify: () => ({}) })
    await h.run('First message that is long enough to count.', { sessionId: 'cost' })
    await h.run('Second message that is long enough to count.', { sessionId: 'cost' })
    snap('spend cap cost', h)
    const state = await h.assistant.getSpendState('cost')
    expect(norm(state)).toMatchSnapshot('spend cap cost state')
  })

  it('a staged write resumed by id after the cap was reached is not refused', async () => {
    const h = harness({ tools: true, options: { spendCap: { sessionCallLimit: 1 } }, responses: [tools(call('t1', 'write_file', { path: 'summary.md', content: 'staged' })), 'Blue.', 'Done, written.'] })
    const staged = await h.run('Write a summary to summary.md', { sessionId: 'cap-resume' })
    await h.run('Is the sky blue today, in a few words?', { sessionId: 'cap-resume' })
    await h.run('Yes, go ahead.', { sessionId: 'cap-resume', approved: true, pendingActionId: staged.pendingActionId })
    snap('spend cap resume exempt', h)
  })

  it('a stop while the turn is running is a cancelled result, and the next turn starts clean', async () => {
    const h = harness({ streamChunks: ['Tokyo ', 'is ', 'in JST.'] })
    const stop = new AbortController()
    await h.run('Tell me about time zones in Japan and why they matter.', { sessionId: 'stop', signal: stop.signal, onToken: () => stop.abort() })
    await settle()
    await h.run('And what about Korea, in a few words, please.', { sessionId: 'stop' })
    snap('stopped mid turn', h)
  })

  it('a stop that arrives after the reply is ignored', async () => {
    const h = harness({ streamChunks: ['Done.'] })
    const stop = new AbortController()
    await h.run('Tell me about time zones in Japan and why they matter.', { sessionId: 'late-stop', signal: stop.signal })
    stop.abort()
    await settle()
    snap('stopped late', h)
  })

  it('a flagged reply twice in a row: the retry is retried once more, then the last answer stands', async () => {
    const h = harness({ streamChunks: ['I will check the folder.'], options: { replyAudit: true }, sideResponses: [['You audit one reply of a coding assistant', PROMISED]] })
    await h.run('Tell me what you did to the notes folder.', { sessionId: 'audit2' })
    snap('audit retry twice', h)
    expect(norm(await h.assistant.getSpendState('audit2'))).toMatchSnapshot('audit retry twice state')
  })

  it('an audit retry that throws keeps the flagged reply with the audit notice', async () => {
    const h = harness({ streamChunks: ['Working on it.'], failStreamFrom: 2, options: { replyAudit: true }, sideResponses: [['You audit one reply of a coding assistant', FLAGGED]] })
    await h.run('Tell me what you did to the notes folder.', { sessionId: 'audit-throw' })
    snap('audit retry throws', h)
  })

  it('a turn that throws is traced as an error and rethrown', async () => {
    const h = harness({ failStreamFrom: 1, classify: () => ({ isTrivial: true }) })
    await h.run('Tell me about time zones in Japan and why they matter.', { sessionId: 'boom' })
    snap('turn throws', h)
  })

  it('usage totals: the audit and the next-step calls are added to the turn and to the session spend', async () => {
    const h = harness({ streamChunks: ['Here is the summary.'], options: { replyAudit: true, goalGraphSuggestMode: 'enabled' }, sideResponses: [['You audit one reply of a coding assistant', '{"claimsUnrecordedWork": false, "promisesWorkNotDone": false, "unverifiedOutsideFacts": false, "contradictsCommandOutput": false, "contradictsRecordedWork": false, "leaksSelfCorrection": false}'], ['You check whether a short reply', '{"respondsToMessage": true}']] })
    await h.run('Summarise the meeting notes for me please.', { sessionId: 'usage' })
    await h.run('Now list the decisions from them please.', { sessionId: 'usage' })
    snap('usage totals', h)
    expect(norm(await h.assistant.getSpendState('usage'))).toMatchSnapshot('usage totals state')
  })
})
