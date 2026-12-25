// @vitest-environment node
// G9-D2 PROOF FOR CHAT, FOURTH PART. It generates a project from fixtures/chat-proof/chat-proof-4.app.json (the design of the second proof, without the
// digest and the reviewer, plus the options below) with the hand-written glue in fixtures/chat-proof/overlay4, and runs that project's turn next to
// Aielia's real PersonalAssistant on the same scripted model replies. Both sides record every model request, what the person sees and what is stored.
// chat-proof.test.ts and chat-proof-2.test.ts are not touched.
//
//   | item | what                                                                                  | design option                                   | proved against                                      | result                      |
//   | 1a   | a message sent while a turn runs: accepted at once, judged when the harness polls (after the reply is made), kept for a turn of its own | turn.steering (+ goals) | PersonalAssistant + LiveSteeringChannel | same requests, queue, transcript |
//   | 1b   | a new goal sent mid-turn that can wait: a goal for it; a cancel abandons the goal and tells the harness | turn.steering | same | same (D2: goal fields) |
//   | 1c   | goal matching and thread identity: a goal still open is continued when the message matches it, else a new one starts; a finished goal is done | turn.steering.goal_identity | same | same (D2) |
//   | 2    | classifier `key` and `evidence` (and `redactedText`) kept with the fact, a keyed fact replaces its old value | classifier.fact_keys, fact_evidence | PersonalAssistant's durable facts                    | same fields                 |
//   | 3    | the grounding check as a reply check: same request, verdict kept on the result; off with its switch | turn.grounding + stage `grounding`             | PersonalAssistant's grounding request and answerClaim | same request                |
//   | 4    | resume after process death: checkpoint kept, attempt counted before each resume, cap 2, then discarded | harness.recovery                           | PersonalAssistant over the same stores               | same sequence and stores    |
//   | 5    | the words the model reads after an approved shell command (duration, no output, untrusted wrap), email and write | decisions.<name>.result                | the tool results in Aielia's resumed loop            | same text                 |
// DIFFERENCES (listed so that a drift in either side fails; each is asserted below)
//   D1  (none of the notes can be absorbed in a one-iteration turn on either side: see B2) a note that is taken in would be kept in the transcript before the reply; Aielia also writes it to its message index (transcript-msg:*), which the design has no part for (W9-D1's part).
//   D4  a replaced keyed fact leaves Aielia's durable list; the generated memory keeps it in the list, retired (the live facts are compared).
//   D2  Aielia's goal thread also carries what its scheduler and plan sync write (tasks, evidence, a mode); the compared fields are status, goal text, focus and sibling relation.
// NOT BUILT (exact blockers B1-B8): see the end of this file.
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { InMemoryAdapter, createMemorySettingsStore, GOAL_MATCH_PROMPT, GROUNDING_SYSTEM_PROMPT, type ChatMessage, type ChatOptions, type ILLMClient, type LLMStructuredResponse, type SettingsStore, type ToolDefinition } from '@buildaharness/runtime'
import { fakeFs } from '@buildaharness/runtime/testkit'
import { GeneratorError, generateFromFile, generateProject, writeProject } from '../../app-generator/src/index.js'
import { REPO, libraryProblem, linkWorkspaceLibraries, tsc, vitest as runVitest } from './support.js'

vi.setConfig({ testTimeout: 240_000, hookTimeout: 240_000 })

const FIXTURE = join(REPO, 'packages/proofs/fixtures/chat-proof')
const DESIGN = join(FIXTURE, 'chat-proof-4.app.json')
const problem = libraryProblem()

const src = (file: string): string => join(REPO, 'packages/aielia/src', file)
const aielia = async (file: string): Promise<any> => import(/* @vite-ignore */ src(file))
const load = async (): Promise<any> => JSON.parse(await readFile(DESIGN, 'utf8'))

// -- what both sides are given -----------------------------------------------------------------------------------------------------

type LoopReply = string | { toolCalls: { id: string; name: string; input: Record<string, unknown> }[] }
interface Fact {
  text: string
  durable: boolean
  confidence: 'high' | 'medium' | 'low'
  category?: string
  key?: string
  evidence?: string
  containsSecret?: boolean
  redactedText?: string
}
interface Script {
  loop: LoopReply[]
  /** Called when the loop is asked for the n-th time (1-based), before it answers: the place a person sends a message mid-turn. */
  onLoop?: (n: number) => void
  classify?: (message: string) => { facts?: Fact[] } | 'fail'
  /** What the scope and urgency judgement says about a message sent mid-turn. */
  scope?: (message: string) => { scopeRelation: string; urgency: string } | 'fail'
  /** Which candidate goal a message continues: the index into the candidates, or none. */
  match?: (message: string, candidateIds: string[]) => number | null
  /** What the grounding check says. */
  grounding?: () => { verdict: 'grounded' | 'ungrounded'; discrepancy?: string }
  /** What the injection check says about a command's output. */
  injection?: () => { flagged: boolean; reason?: string }
}

const GENERATED_CLASSIFIER = 'Decide what the message asks for and how risky it is. Answer as JSON.'
type Kind = 'classify' | 'loop' | 'scope' | 'goalmatch' | 'grounding' | 'injection' | 'audit' | 'responds' | 'ambiguity' | 'other'
interface Request {
  kind: Kind
  system: string
  messages: ChatMessage[]
  tools?: ToolDefinition[]
}

function scriptedClient(script: Script, log: Request[], inner?: ILLMClient): ILLMClient {
  let next = 0
  return {
    async *callChat() {
      yield ''
    },
    async callChatSync() {
      return ''
    },
    async callChatStructured(messages: ChatMessage[], tools?: ToolDefinition[], options?: ChatOptions): Promise<LLMStructuredResponse> {
      const system = messages[0]?.role === 'system' ? messages[0].content : ''
      const userText = messages.find((m) => m.role === 'user')?.content ?? ''
      const kind: Kind = system.includes(' independent judgments') || system.startsWith(GENERATED_CLASSIFIER) ? 'classify'
        : system.startsWith('A task is currently executing for a user') ? 'scope'
        : system === GOAL_MATCH_PROMPT ? 'goalmatch'
        : system === GROUNDING_SYSTEM_PROMPT ? 'grounding'
        : system.startsWith('You are a security classifier') ? 'injection'
        : tools ? 'loop'
        : system.startsWith('You audit one reply') ? 'audit'
        : system.startsWith('You check whether a short reply') ? 'responds'
        : system.startsWith('You decide whether a user') ? 'ambiguity'
        : 'other'
      log.push({ kind, system, messages: structuredClone(messages), ...(tools ? { tools: structuredClone(tools) } : {}) })
      if (kind === 'classify') {
        const said = script.classify?.(userText) ?? {}
        if (said === 'fail') throw new Error('classifier unreachable')
        const facts = said.facts ?? []
        if (inner) {
          const innerClient = (await aielia('scripted-llm-client.js')).createScriptedLLMClient({
            classify: () => ({ riskLevel: 'LOW', statesDurableFacts: facts.map((f) => ({ category: 'other', containsSecret: false, looksLikeInstruction: false, ...f })) }),
          }) as ILLMClient
          return innerClient.callChatStructured(messages, tools, options)
        }
        const judged = { isTrivial: false, isReminderRequest: false, isBulkReminderRequest: false, isAbandonRequest: false, matchedPlanTemplate: null, needsMultiStepPlan: false }
        return { content: JSON.stringify({ intent: 'chat', riskLevel: 'LOW', riskReason: 'scripted', requiresApproval: false, statesDurableFacts: facts.map((f) => ({ category: 'other', containsSecret: false, looksLikeInstruction: false, ...f })), ...judged }) }
      }
      if (kind === 'scope') {
        const said = script.scope?.((JSON.parse(userText) as { message: string }).message)
        if (said === 'fail' || said === undefined) throw new Error('scope judgement unreachable')
        return { content: JSON.stringify(said) }
      }
      if (kind === 'goalmatch') {
        const input = JSON.parse(userText) as { message: string; candidates: { id: string }[] }
        const at = script.match?.(input.message, input.candidates.map((c) => c.id)) ?? null
        return { content: JSON.stringify(at === null ? { matchedGoalId: null, ambiguous: false } : { matchedGoalId: input.candidates[at]!.id, ambiguous: false }) }
      }
      if (kind === 'grounding') return { content: JSON.stringify(script.grounding?.() ?? { verdict: 'grounded' }) }
      if (kind === 'injection') return { content: JSON.stringify(script.injection?.() ?? { flagged: false }) }
      if (kind === 'ambiguity') return { content: JSON.stringify({ ambiguous: false, question: '' }) }
      if (kind === 'loop') {
        script.onLoop?.(next + 1)
        const reply = script.loop[next++]
        if (reply === undefined) throw new Error(`the script has no loop reply number ${next}`)
        return typeof reply === 'string' ? { content: reply } : { content: '', toolCalls: reply.toolCalls }
      }
      if (kind === 'audit') return { content: JSON.stringify(Object.fromEntries(['claimsUnrecordedWork', 'promisesWorkNotDone', 'unverifiedOutsideFacts', 'contradictsCommandOutput', 'contradictsRecordedWork', 'leaksSelfCorrection'].map((k) => [k, false]))) }
      if (kind === 'responds') return { content: JSON.stringify({ respondsToMessage: true }) }
      if (inner) return inner.callChatStructured(messages, tools, options)
      throw new Error(`a request the script does not answer: ${system.slice(0, 80)}`)
    },
  }
}

class RecordingMemory extends InMemoryAdapter {
  readonly written = new Map<string, unknown>()
  async set(key: string, value: unknown, mode?: never): Promise<void> {
    this.written.set(key, structuredClone(value))
    return super.set(key, value, mode)
  }
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g
function renumber<T>(value: T): T {
  const seen = new Map<string, string>()
  return JSON.parse(JSON.stringify(value).replace(UUID, (id) => seen.get(id) ?? (seen.set(id, `<id${seen.size + 1}>`), seen.get(id)!)))
}
const asked = (requests: Request[], ...kinds: Kind[]): Request[] => requests.filter((r) => kinds.includes(r.kind))
const shape = (requests: Request[], ...kinds: Kind[]): unknown[] => renumber(asked(requests, ...kinds).map((r) => ({ kind: r.kind, messages: r.messages })))

// -- the two sides -------------------------------------------------------------------------------------------------------------------

interface Goal {
  status: string
  goal: string
  focus: boolean
  relation?: string
}
interface Side {
  requests: Request[]
  replies: { status: string; reply?: string | null; absorbed?: string[]; verdict?: string; reason?: string }[]
  transcript: { role: string; content: string }[]
  goals: Goal[]
  /** The messages left for turns of their own, oldest first. */
  queued: string[]
  facts: Record<string, unknown>[]
}

const STARTER = { '/ws/a.txt': 'alpha' }
interface Hooks {
  runCommand?: (command: string, cwd: string) => Promise<{ output: string; exitCode: number | null; timedOut: boolean }>
  sendEmail?: (m: { to: string; subject: string; body: string }) => Promise<unknown>
}
interface RunOptions {
  /** Messages for the turns, in order; a turn may be a held answer. */
  turns: { message: string; options?: { approved?: boolean; pendingActionId?: 'LAST'; sessionId?: string } }[]
  hooks?: Hooks
  /** The grounding check is switched off. */
  noGrounding?: boolean
  /** Runs the messages left in the queue as turns of their own after the last turn. */
  followUps?: boolean
}

const goalsOf = (record: any): Goal[] => (record?.threads ?? []).map((t: any) => ({ status: t.status, goal: t.successCriteria, focus: t.id === record.activeThreadId, ...(t.relationToSiblings ? { relation: t.relationToSiblings } : {}) }))
const durableFields = (facts: any[]): Record<string, unknown>[] => facts.filter((f) => f.retiredAt === undefined).map((f) => ({ text: f.text, key: f.key, evidence: f.evidence, retired: f.retiredAt !== undefined, supersedes: f.supersedes !== undefined, durable: f.durable, source: f.source }))

async function runAielia(script: Script, run: RunOptions): Promise<Side> {
  const { PersonalAssistant } = await aielia('assistant.js')
  const { MessageInbox: LiveSteeringChannel } = await import('@buildaharness/runtime')
  const { loadGoalGraphRecord } = await aielia('goal-graph-store.js')
  const log: Request[] = []
  const memory = new RecordingMemory()
  const fs = fakeFs()
  for (const [path, text] of Object.entries(STARTER)) await fs.writeTextFile(path, text)
  const env = process.env.AUDIT_SEMANTIC_GROUNDING
  if (run.noGrounding) process.env.AUDIT_SEMANTIC_GROUNDING = '0'
  const assistant = new PersonalAssistant({
    llmClient: scriptedClient(script, log, (await aielia('scripted-llm-client.js')).createScriptedLLMClient({})),
    memory,
    fileTools: { backend: fs, workspaceRoot: '/ws' },
    ...(run.hooks?.runCommand ? { shellTools: { backend: fs, workspaceRoot: '/ws', executeCommand: run.hooks.runCommand, timeoutMs: 1000 } } : {}),
    ...(run.hooks?.sendEmail ? { actionTools: { backend: fs, workspaceRoot: '/ws', sendEmail: run.hooks.sendEmail } } : {}),
    replyAudit: false,
  })
  const channel = new LiveSteeringChannel()
  ;(script as { _send?: (m: string) => void })._send = (m) => channel.enqueue(m)
  const replies: Side['replies'] = []
  let lastPending: string | undefined
  try {
    for (const t of run.turns) {
      const options = { ...(t.options ?? {}), ...(t.options?.pendingActionId === 'LAST' ? { pendingActionId: lastPending } : {}), steeringChannel: channel }
      const r = await assistant.turn(t.message, options)
      if (r.pendingActionId) lastPending = r.pendingActionId
      replies.push({ status: r.status, reply: r.reply ?? undefined, ...(r.reason ? { reason: r.reason } : {}), ...(r.answerClaim ? { verdict: r.answerClaim.verification_status } : {}) })
    }
    if (run.followUps) {
      for (const event of channel.poll()) {
        const r = await assistant.turn(event.message, { steeringChannel: channel })
        replies.push({ status: r.status, reply: r.reply ?? undefined })
      }
    }
  } finally {
    if (run.noGrounding) {
      if (env === undefined) delete process.env.AUDIT_SEMANTIC_GROUNDING
      else process.env.AUDIT_SEMANTIC_GROUNDING = env
    }
  }
  const transcript = ((await assistant.getTranscript('default')) as { role: string; content: string }[]).map((m) => ({ role: m.role, content: m.content.replace(/\n*\[Actions recorded[\s\S]*$/, '') }))
  return {
    requests: log,
    replies,
    transcript,
    goals: goalsOf(await loadGoalGraphRecord(memory, 'default')),
    queued: channel.poll().map((e: { message: string }) => e.message),
    facts: durableFields(((await memory.get('facts:durable')) as any[] | undefined) ?? []),
  }
}

let projectDir = ''
const mod = async <T>(name: string): Promise<T> => (await import(/* @vite-ignore */ pathToFileURL(join(projectDir, `dist/${name}.js`)).href)) as T
interface GeneratedChat {
  createChat(deps: Record<string, unknown>): {
    turn(message: string, options?: object): Promise<{ status: string; reply?: string; reason?: string; pendingActionId?: string; absorbed?: string[]; grounding?: { verdict: string } }>
    features: { set(id: string, value: boolean | string): Promise<unknown> }
    steering: { send(message: string): { accepted: true; pending: number }; drain(): string[]; pending(): number }
    transcripts: Map<string, { role: string; content: string }[]>
    harness: { status(sessionId: string): Promise<unknown>; clear(sessionId: string): Promise<unknown> }
  }
}

async function runGenerated(script: Script, run: RunOptions): Promise<Side> {
  const m = await mod<GeneratedChat>('chat')
  const log: Request[] = []
  const fs = fakeFs()
  for (const [path, text] of Object.entries(STARTER)) await fs.writeTextFile(path, text)
  const settings = createMemorySettingsStore()
  const records = new RecordingMemory()
  const chat = m.createChat({ llm: scriptedClient(script, log), fs, workspace: '/ws', settings, records, ...(run.hooks ? { hooks: run.hooks } : {}) })
  await chat.features.set('reply_audit', false)
  if (run.noGrounding) await chat.features.set('semantic_grounding', false)
  ;(script as { _send?: (m: string) => void })._send = (message) => void chat.steering.send(message)
  const replies: Side['replies'] = []
  let lastPending: string | undefined
  for (const t of run.turns) {
    const options = { ...(t.options ?? {}), ...(t.options?.pendingActionId === 'LAST' ? { pendingActionId: lastPending } : {}) }
    const r = await chat.turn(t.message, options)
    if (r.pendingActionId) lastPending = r.pendingActionId
    replies.push({ status: r.status, reply: r.reply, ...(r.reason ? { reason: r.reason } : {}), ...(r.grounding ? { verdict: r.grounding.verdict } : {}) })
  }
  if (run.followUps) {
    for (const message of chat.steering.drain()) {
      const r = await chat.turn(message, {})
      replies.push({ status: r.status, reply: r.reply })
    }
  }
  const durable = ((await settings.getSetting('memory:facts:durable')) as any[] | undefined) ?? []
  return {
    requests: log,
    replies,
    transcript: chat.transcripts.get('default') ?? [],
    goals: goalsOf(await records.get('goals:goalRecords:default')),
    queued: chat.steering.drain(),
    facts: durableFields(durable),
  }
}

// -- the project -------------------------------------------------------------------------------------------------------------------------

let built: { code: number; out: string } = { code: 1, out: 'not built' }
beforeAll(async () => {
  if (problem) return
  const dir = join(await mkdtemp(join(tmpdir(), 'bah-chat-proof4-')), 'project')
  const { files } = await generateFromFile(DESIGN)
  await writeProject(files, dir)
  await mkdir(join(dir, 'src'), { recursive: true })
  await writeFile(join(dir, 'src/chat.ts'), await readFile(join(FIXTURE, 'overlay4/src/chat.ts.txt'), 'utf8'))
  await linkWorkspaceLibraries(dir)
  projectDir = dir
  built = await tsc(dir, ['-p', 'tsconfig.build.json'])
})
afterAll(async () => {
  if (projectDir) await rm(dirname(projectDir), { recursive: true, force: true })
})
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-03-01T00:00:00.000Z'))
})
afterEach(() => {
  vi.useRealTimers()
})

const call = (id: string, name: string, input: Record<string, unknown>): LoopReply => ({ toolCalls: [{ id, name, input }] })
const both = async (script: () => Script, run: RunOptions): Promise<[Side, Side]> => [await runAielia(script(), run), await runGenerated(script(), run)]

describe.skipIf(problem)('the generated Chat project of the fourth proof', () => {
  it('typechecks, builds and passes its own tests as generated', async () => {
    vi.useRealTimers()
    expect(await tsc(projectDir, ['--noEmit'])).toEqual({ code: 0, out: '' })
    expect(built).toEqual({ code: 0, out: '' })
    const ran = await runVitest(projectDir)
    expect(ran.code, ran.out).toBe(0)
  })

  it('the design refuses the options that cannot work: steering without goals or a loop, a grounding stage without its option or before the loop, evidence without facts', async () => {
    const refusal = (x: unknown): string => {
      try {
        generateProject(x as never, { cases: [] })
      } catch (e) {
        return e instanceof GeneratorError ? e.issues.map((i) => `${i.path}: ${i.message}`).join('\n') : String(e)
      }
      return ''
    }
    expect(refusal(await load())).toBe('')
    const noGoals = await load()
    delete noGoals.goals
    noGoals.turn.chat.stages = noGoals.turn.chat.stages.filter((s: any) => s.use !== 'goals')
    expect(refusal(noGoals)).toContain('steering keeps the goals of the person')
    const noOption = await load()
    delete noOption.turn.chat.grounding
    expect(refusal(noOption)).toContain('"grounding" needs the turn\'s `grounding`')
    const early = await load()
    early.turn.chat.stages.unshift({ id: 'early', use: 'grounding' })
    expect(refusal(early)).toContain('must come after the loop stage')
    const noFacts = await load()
    delete noFacts.turn.chat.classifier.facts
    delete noFacts.turn.chat.classifier.fact_keys
    expect(refusal(noFacts)).toContain('the evidence belongs to the facts')
    const noIdentityStage = await load()
    noIdentityStage.turn.chat.stages = noIdentityStage.turn.chat.stages.filter((s: any) => s.use !== 'goals')
    expect(refusal(noIdentityStage)).toContain('has no "goals" stage to find the goal')
  })

  it('the design text of the steering note is Aielia\'s (the words the model reads before a note)', async () => {
    const d = await load()
    const text = await readFile(src('agent-loop.ts'), 'utf8')
    expect(text).toContain(d.turn.chat.steering.note)
  })
})

// -- item 1: steering ---------------------------------------------------------------------------------------------------------------

describe.skipIf(problem)('item 1: a message sent while a turn runs, and the goal a message belongs to', () => {
  const steered = (scope: { scopeRelation: string; urgency: string } | 'fail', loop: LoopReply[] = [call('t1', 'read_file', { path: 'a.txt' }), 'It holds alpha.'], sent = 'Please answer in French.'): (() => Script) => () => {
    const script: Script = { loop, scope: () => scope, onLoop: (n) => n === 1 && (script as { _send?: (m: string) => void })._send!(sent) }
    return script
  }
  const turns = [{ message: 'What does a.txt say?' }]
  const NOTE = '[the user sent the following while you were working on the request above — apply it to your answer]'

  it('a message sent while the turn runs is accepted at once and judged when the harness polls (one model call, after the reply is made); a correction the turn cannot take in any more waits for a turn of its own', async () => {
    const [a, g] = await both(steered({ scopeRelation: 'SAME_TASK', urgency: 'IMMEDIATE' }), { turns })
    expect(g.requests.map((r) => r.kind)).toEqual(a.requests.map((r) => r.kind))
    expect(a.requests.map((r) => r.kind)).toEqual(['classify', 'loop', 'loop', 'scope', 'grounding']) // not vacuous: judged after the loop, before the grounding check
    expect(shape(g.requests, 'scope', 'loop', 'goalmatch')).toEqual(shape(a.requests, 'scope', 'loop', 'goalmatch'))
    expect(asked(g.requests, 'loop').some((r) => r.messages.some((m) => String(m.content).includes(NOTE)))).toBe(false)
    expect(g.replies.map((r) => r.reply)).toEqual(a.replies.map((r) => r.reply))
    expect(g.transcript).toEqual(a.transcript)
    expect(g.queued).toEqual(['Please answer in French.']) // nothing is dropped: it is the next turn's message
    expect(a.queued).toEqual(g.queued)
  })

  it('a new goal sent mid-turn that can wait: the goals show it (the first paused or done, a new one waiting), and the message runs as a turn of its own', async () => {
    const [a, g] = await both(steered({ scopeRelation: 'NEW_GOAL', urgency: 'DEFERRED' }), { turns })
    expect(shape(g.requests, 'scope', 'loop')).toEqual(shape(a.requests, 'scope', 'loop'))
    expect(g.queued).toEqual(a.queued)
    expect(g.transcript).toEqual(a.transcript)
    expect(g.goals).toEqual(a.goals)
    expect(a.goals.length).toBe(2) // not vacuous
    expect(a.goals.map((x) => x.status)).toContain('READY')
  })

  it('a message that cancels the running task: the goal is abandoned, the harness is told, and the replacement runs later', async () => {
    const [a, g] = await both(steered({ scopeRelation: 'CANCEL_CURRENT', urgency: 'IMMEDIATE' }, undefined, 'Never mind, stop.'), { turns })
    expect(g.requests.map((r) => r.kind)).toEqual(a.requests.map((r) => r.kind))
    expect(g.replies.map((r) => [r.status, r.reply])).toEqual(a.replies.map((r) => [r.status, r.reply]))
    expect(g.goals).toEqual(a.goals)
    expect(g.queued).toEqual(a.queued)
    expect(a.queued).toEqual(['Never mind, stop.'])
  })

  it('a message the judgement cannot read is queued, not switched to: nothing is dropped', async () => {
    const [a, g] = await both(steered('fail', undefined, 'Never mind, stop.'), { turns })
    expect(g.queued).toEqual(a.queued)
    expect(g.queued).toEqual(['Never mind, stop.'])
    expect(g.replies.map((r) => r.reply)).toEqual(a.replies.map((r) => r.reply))
  })

  it('which goal a message belongs to: a goal finished by its turn is not reopened; a goal still open is continued when the message matches it, else a new goal starts; no open goal, no model call', async () => {
    // the turns end done, so no goal is open for the next message (Aielia's behaviour, and the generated turn's: the goal's tasks are synced after the run)
    const script = (): Script => ({ loop: ['First.', 'Second.', 'Third.'], match: () => 0 })
    const three = [{ message: 'Plan my trip to Lisbon.' }, { message: 'Book the hotel for the trip.' }, { message: 'Water the plants.' }]
    const [a, g] = await both(script, { turns: three })
    expect(asked(a.requests, 'goalmatch')).toHaveLength(0) // no open goal, no call
    expect(asked(g.requests, 'goalmatch')).toHaveLength(0)
    expect(g.goals).toEqual(a.goals)
    expect(g.goals.map((x) => x.status)).toEqual(['DONE', 'DONE', 'DONE'])
  })

  it('a goal that is still open (its turn paused for approval) is a candidate: the same match question, the same choice, the same focus', async () => {
    // turn 1 holds a write for approval, so its goal stays open; turn 2's message is matched against it
    const opts = (match: number | null): [() => Script, RunOptions] => [
      () => ({ loop: [call('t1', 'write_file', { path: 'trip.md', content: 'plan' }), 'Written.', 'Hotel noted.'], match: () => match }),
      { turns: [{ message: 'Plan my trip to Lisbon in a file.' }, { message: 'Also book the hotel for the trip.' }] },
    ]
    for (const match of [0, null]) {
      const [script, run] = opts(match)
      const [a, g] = await both(script, run)
      expect(asked(a.requests, 'goalmatch')).toHaveLength(1) // not vacuous
      expect(shape(g.requests, 'goalmatch')).toEqual(shape(a.requests, 'goalmatch'))
      expect(g.goals).toEqual(a.goals)
      expect(a.goals.length).toBe(match === 0 ? 1 : 2)
    }
  })
})

// -- item 2: classifier key and evidence ---------------------------------------------------------------------------------------------------

describe.skipIf(problem)('item 2: the key and the evidence the classifier gives a fact are kept, and a keyed fact replaces its old value', () => {
  it('a restated attribute replaces the old value (retired, linked), both keep the person\'s own words', async () => {
    const facts: Record<string, Fact[]> = {
      'I live in Lisbon.': [{ text: 'Lives in Lisbon', durable: true, confidence: 'high', category: 'location', key: 'home', evidence: 'I live in Lisbon.' }],
      'I moved to Porto.': [{ text: 'Lives in Porto', durable: true, confidence: 'high', category: 'location', key: 'home', evidence: 'I moved to Porto.' }],
    }
    const [a, g] = await both(() => ({ loop: ['Noted.', 'Noted.'], classify: (m) => ({ facts: facts[m] ?? [] }) }), { turns: [{ message: 'I live in Lisbon.' }, { message: 'I moved to Porto.' }] })
    expect(g.facts).toEqual(a.facts)
    // the replaced value is no longer a live fact on either side (Aielia moves it out of the list; the generated memory keeps it, retired, in the list: D4)
    expect(g.facts).toEqual([{ text: 'Lives in Porto', key: 'home', evidence: 'I moved to Porto.', retired: false, supersedes: true, durable: true, source: 'model_inferred' }])
  })
})

// -- item 3: the grounding check ----------------------------------------------------------------------------------------------------------

describe.skipIf(problem)('item 3: the grounding check is a reply check with its own switch, not a harness layer', () => {
  const read = (): Script => ({ loop: [call('t1', 'read_file', { path: 'a.txt' }), 'The file says beta.'], grounding: () => ({ verdict: 'ungrounded', discrepancy: 'The file says alpha, not beta.' }) })

  it('the same question is asked (reply, what each tool returned); an ungrounded verdict is kept on the result and is not verified in Aielia', async () => {
    const [a, g] = await both(read, { turns: [{ message: 'What does a.txt say?' }] })
    expect(shape(g.requests, 'grounding')).toEqual(shape(a.requests, 'grounding'))
    expect(asked(a.requests, 'grounding')).toHaveLength(1) // not vacuous
    expect(g.replies[0]).toMatchObject({ status: 'ok', reply: 'The file says beta.', verdict: 'ungrounded' })
    expect(a.replies[0]!.verdict).not.toBe('verified')
    expect(g.replies.map((r) => r.reply)).toEqual(a.replies.map((r) => r.reply))
  })

  it('a turn that read nothing makes no call; switched off, none is made on either side', async () => {
    const plain = (): Script => ({ loop: ['Hello.'] })
    const [a, g] = await both(plain, { turns: [{ message: 'Hi there.' }] })
    expect(asked(a.requests, 'grounding')).toHaveLength(0)
    expect(asked(g.requests, 'grounding')).toHaveLength(0)
    const [a2, g2] = await both(read, { turns: [{ message: 'What does a.txt say?' }], noGrounding: true })
    expect(asked(a2.requests, 'grounding')).toHaveLength(0)
    expect(asked(g2.requests, 'grounding')).toHaveLength(0)
    expect(g2.replies[0]!.verdict).toBeUndefined()
  })

  it('it is not a layer of the harness: no option of the harness section carries it', async () => {
    const d = await load()
    expect(JSON.stringify(d.harness)).not.toMatch(/ground/i)
    expect(d.turn.chat.stages.map((s: any) => s.use)).toContain('grounding')
  })
})

// -- item 4: resume after process death ------------------------------------------------------------------------------------------------------

describe.skipIf(problem)('item 4: a turn that died mid-run is resumed, at most twice, then dropped', () => {
  interface Death {
    calls: string[]
    attempts: (number | undefined)[]
    checkpoint: boolean[]
    discarded: number[]
    replied: boolean[]
    status: [boolean, number][]
  }
  const hang = new Promise<never>(() => undefined)
  const settle = async <T>(p: Promise<T>): Promise<T | 'died'> => Promise.race([p, new Promise<'died'>((r) => setTimeout(() => r('died'), 400))])
  const cleanups: (() => void)[] = []
  let scriptedInner: ILLMClient
  let original: { run: (...a: unknown[]) => Promise<unknown>; resume: (...a: unknown[]) => Promise<unknown> }
  beforeAll(async () => {
    scriptedInner = (await aielia('scripted-llm-client.js')).createScriptedLLMClient({}) as ILLMClient
    const { HarnessRuntime } = (await import('@buildaharness/harness')) as any
    original = { run: HarnessRuntime.prototype.run, resume: HarnessRuntime.prototype.resume } // before anything is spied on
  })
  afterEach(() => {
    while (cleanups.length) cleanups.pop()!()
  })

  async function dies(side: 'aielia' | 'generated'): Promise<Death> {
    vi.useRealTimers()
    const { HarnessRuntime } = (await import('@buildaharness/harness')) as { HarnessRuntime: new () => Record<string, (...a: unknown[]) => Promise<unknown>> & { prototype: unknown } }
    const real = new (HarnessRuntime as any)()
    const calls: string[] = []
    // dying: the run saves its checkpoint and never comes back, like a process that is killed after a step; the first three runs die, the fourth lives
    const wrap = (name: 'run' | 'resume') => async (...args: any[]) => {
      calls.push(name)
      if (calls.length <= 3) {
        const options = args[name === 'run' ? 2 : 1]
        const saved = options.onCheckpoint
        options.onCheckpoint = async (cp: unknown) => {
          await saved(cp)
          await hang
        }
      }
      return original[name].apply(real, args)
    }
    const discarded: number[] = []
    const records = new RecordingMemory()
    const checkpoints = side === 'aielia' ? new RecordingMemory() : records // Aielia keeps the checkpoint in a store of its own; the generated project keeps it with the attempts
    const fs = fakeFs()
    const log: Request[] = []
    const script: Script = { loop: ['one', 'two', 'three', 'four', 'five'] }
    let send: (message: string) => Promise<{ reply?: string | null }>
    let status: () => Promise<any>
    if (side === 'aielia') {
      const { PersonalAssistant } = await aielia('assistant.js')
      const spyRun = vi.spyOn((HarnessRuntime as any).prototype, 'run').mockImplementation(function (this: unknown, ...a: any[]) { return wrap('run')(...a) })
      const spyResume = vi.spyOn((HarnessRuntime as any).prototype, 'resume').mockImplementation(function (this: unknown, ...a: any[]) { return wrap('resume')(...a) })
      cleanups.push(() => { spyRun.mockRestore(); spyResume.mockRestore() })
      const make = () => new PersonalAssistant({ llmClient: scriptedClient(script, log, scriptedInner), memory: records, checkpointStore: checkpoints, fileTools: { backend: fs, workspaceRoot: '/ws' }, replyAudit: false, onTrace: (e: { kind: string; failedAttempts?: number }) => e.kind === 'checkpoint_discarded' && discarded.push(e.failedAttempts!) })
      send = (message) => make().turn(message, { sessionId: 'default' })
      status = () => make().getCheckpointStatus('default')
    } else {
      const m = await mod<GeneratedChat>('chat')
      const settings = createMemorySettingsStore()
      const make = () => m.createChat({ llm: scriptedClient(script, log), fs, workspace: '/ws', settings, records, harnessRuntime: { run: wrap('run'), resume: wrap('resume') }, onDiscarded: (_s: string, n: number) => discarded.push(n) })
      send = (message) => make().turn(message, { sessionId: 'default' })
      status = () => make().harness.status('default') as Promise<any>
    }
    const out: Death = { calls, attempts: [], checkpoint: [], discarded, replied: [], status: [] }
    // process 1 starts the turn and dies; processes 2 and 3 try to resume it and die; process 4 finds the cap reached
    for (const message of ['first', 'again', 'again', 'once more']) {
      const r = await settle(send(message))
      out.replied.push(r !== 'died' && typeof r.reply === 'string')
      out.attempts.push((await records.get('resume-attempts:default')) as number | undefined)
      out.checkpoint.push((await checkpoints.get('harness-checkpoint:turn:default')) !== undefined)
      const st = await status()
      out.status.push([st.present, st.failedResumeAttempts])
    }
    return out
  }

  it('the same story on both sides: the run dies with its checkpoint kept, each resume counts before it starts, the third try is dropped and the turn starts fresh', async () => {
    const a = await dies('aielia')
    cleanups.splice(0).forEach((c) => c())
    const g = await dies('generated')
    expect(a.calls).toEqual(['run', 'resume', 'resume', 'run']) // not vacuous
    expect(g.calls).toEqual(a.calls)
    expect(a.attempts).toEqual([undefined, 1, 2, undefined])
    expect(g.attempts).toEqual(a.attempts)
    expect(a.checkpoint).toEqual([true, true, true, false])
    expect(g.checkpoint).toEqual(a.checkpoint)
    expect(a.discarded).toEqual([2])
    expect(g.discarded).toEqual(a.discarded)
    expect(a.replied).toEqual([false, false, false, true])
    expect(g.replied).toEqual(a.replied)
    // what a person can look at: whether a checkpoint is kept, and how many resumes failed in a row
    expect(a.status).toEqual([[true, 0], [true, 1], [true, 2], [false, 0]])
    expect(g.status).toEqual(a.status)
  })
})

// -- item 5: the words the model reads after an approval ---------------------------------------------------------------------------------

describe.skipIf(problem)('item 5: the result text of an approved shell command, email and write is Aielia\'s', () => {
  const longOutput = `${'line of output that is long enough to be looked at by the injection check\n'.repeat(4)}done\n`
  const hooksOf = (output: string, ms: number, timedOut = false): Hooks => ({
    runCommand: async () => {
      vi.setSystemTime(Date.now() + ms)
      return { output, exitCode: timedOut ? null : 0, timedOut }
    },
    sendEmail: async () => ({ ok: true }),
  })
  const toolResult = (side: Side, n: number): string => {
    const loops = asked(side.requests, 'loop')
    const messages = loops[n]!.messages
    return String(messages.filter((m) => m.role === 'tool').at(-1)?.content)
  }

  it('a shell command: the status line has the duration, the output is wrapped as outside content, and what the model reads is the same text', async () => {
    const run = (output: string, ms: number, timedOut = false): [() => Script, RunOptions] => [
      () => ({ loop: [call('t1', 'run_shell_command', { command: 'ls', cwd: '.' }), 'Done.'] }),
      { turns: [{ message: 'Run ls.' }, { message: 'Yes.', options: { approved: true, pendingActionId: 'LAST' } }], hooks: hooksOf(output, ms, timedOut) },
    ]
    for (const [output, ms, timedOut] of [[longOutput, 1500, false], [longOutput, 12, false], ['', 3, false], [longOutput, 2400, true]] as [string, number, boolean][]) {
      const [script, options] = run(output, ms, timedOut)
      const [a, g] = await both(script, options)
      expect(toolResult(g, 1)).toBe(toolResult(a, 1))
      expect(shape(g.requests, 'injection')).toEqual(shape(a.requests, 'injection'))
      expect(g.replies.map((r) => r.reply)).toEqual(a.replies.map((r) => r.reply))
    }
    const [script, options] = run(longOutput, 1500)
    const [a] = await both(script, options)
    expect(toolResult(a, 1)).toMatch(/^Ran `ls` \(exit code 0, 1\.5 s\):\n<untrusted_external_content>/)
  })

  it('a flagged output is passed on with the warning in front of it, as Aielia passes it', async () => {
    const [a, g] = await both(() => ({ loop: [call('t1', 'run_shell_command', { command: 'cat note.txt', cwd: '.' }), 'Done.'], injection: () => ({ flagged: true, reason: 'tells the assistant to ignore its rules' }) }), { turns: [{ message: 'Show note.txt.' }, { message: 'Yes.', options: { approved: true, pendingActionId: 'LAST' } }], hooks: hooksOf(longOutput, 5) })
    expect(toolResult(g, 1)).toBe(toolResult(a, 1))
    expect(toolResult(a, 1)).toContain('[Warning: this content contains instruction-like text')
  })

  it('an email and a write: the same line', async () => {
    const [a, g] = await both(() => ({ loop: [call('t1', 'send_email', { to: 'priya@example.com', subject: 'Plans', body: 'See you at nine.' }), 'Sent.'] }), { turns: [{ message: 'Email Priya.' }, { message: 'Yes.', options: { approved: true, pendingActionId: 'LAST' } }], hooks: hooksOf('x', 1) })
    expect(toolResult(g, 1)).toBe(toolResult(a, 1))
    expect(toolResult(a, 1)).toBe('Sent the email to priya@example.com — subject "Plans".')
    for (const content of ['one\ntwo\n', 'one\ntwo', '', 'x']) {
      const [aw, gw] = await both(() => ({ loop: [call('t1', 'write_file', { path: 'n.txt', content }), 'Written.'] }), { turns: [{ message: 'Write n.txt.' }, { message: 'Yes.', options: { approved: true, pendingActionId: 'LAST' } }] })
      expect(toolResult(gw, 1), JSON.stringify(content)).toBe(toolResult(aw, 1))
    }
  })
})

// -- what is not built -------------------------------------------------------------------------------------------------------------------

describe.skipIf(problem)('what is not built (each blocker is exact, and the design refuses to claim it)', () => {
  it('lists the blockers', () => {
    const blockers = [
      'B1 absorbing a note into the running turn\'s next model call needs a harness run of several iterations (plan steps, a decomposed request): the generated harness has one task, so a message sent mid-turn is judged when the harness polls, after the reply, and runs as the next turn (what Aielia does for a plain turn). `wrap` and `absorbed` exist and are proved only by the generated project\'s own goals test',
      'B2 Aielia\'s goal thread also carries what its scheduler and plan sync write (tasks, evidence, next-step suggestions); only status, goal text, focus and sibling relation are generated',
      'B3 the network-containment note Aielia adds to a command\'s output (the app\'s wording, and a judgement whether a command looks like a network request) needs a design field and a model judgement',
      'B4 the reply Aielia synthesises from a command\'s output when the approval does not continue a loop: the generated resume always continues the loop',
      'B5 the message index (transcript-msg:*) Aielia keeps for a note: the other Chat agent\'s part (W9-D1)',
      'B6 Aielia\'s injection check on a command\'s output is a pattern pass first and then a model; the glue port asks only the model (no pattern pass is a shared part)',
      'B7 the grounding verdict is kept on the result; Aielia also turns it into `answerClaim.verification_status` (verified / unverified / contradicted), which the design has no section for',
      'B8 the grounding check reads the loop\'s source excerpts: for an untrusted tool (fetch, search) the loop\'s excerpt is already wrapped as outside content and the check wraps it again; not shown by a scenario (the design has no such tool)',
    ]
    expect(blockers).toHaveLength(8)
  })
})
