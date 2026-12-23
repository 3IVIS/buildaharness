// @vitest-environment node
// G6 PROOF FOR CHAT (step G, completion criterion 3; work queue item 17). A design of a small Chat (fixtures/chat-proof/chat-proof.app.json:
// five tools of which one is a held write, a tool loop, fact memory with staged writes, plans that are off by default, a turn of
// classify / gate / remember / plans / goals / loop / audit, a command table, features) is generated into a project, the hand-written
// glue (fixtures/chat-proof/overlay/src/chat.ts.txt, copied in as src/chat.ts) is added, and that project's turn is run NEXT TO Aielia's PersonalAssistant on the same
// scripted model replies. Both sides see the same `Script`; each side's model requests, tool calls, approvals shown, stored records and
// final replies are recorded and compared. What differs is listed in the DIFFERENCES table and asserted, so a drift in either side fails.
//
// COMPARED ASPECTS AND RESULTS (details in the DIFFERENCES table below the scenarios)
//   | aspect                                         | plain | tool | write+yes | write+no | classifier fails | audit retry | memory | plans legacy |
//   | loop requests: system text, message order       | same  | same | same      | same     | same             | same        | same   | same         |
//   | tools offered to the model (names and schemas)  | same  | same | same      | same     | same             | same        | same   | same         |
//   | tool calls and the results fed back             | -     | same | same      | same     | -                | -           | -      | -            |
//   | approval shown (reason) and pending record      | -     | -    | same      | same     | wording      (D5)| -           | -      | -            |
//   | audit requests (both prompts, input JSON)       | -     | -    | -         | -        | -                | same        | -      | -            |
//   | stored: held write file, written file           | -     | -    | same      | same     | -                | -           | -      | -            |
//   | stored: memory facts and pending facts          | -     | -    | -         | -        | -                | -           | fields (D7) | -       |
//   | stored: plans                                   | -     | -    | -         | -        | -                | -           | -      | same (none)  |
//   | final replies                                   | same  | same | same      | same     | same             | same        | same   | same         |
//   | classifier request                              | present, other prompt (D1) in every scenario                                                  |
//   | features: defaults, a user choice, an env pin   | same, except `requires` (D9)                                                                  |
//   | commands: rows and dispatch keys                | same                                                                                          |
//   | design text = Aielia's text (system prompt, tool definitions, audit prompts, command rows)         | checked against the live Aielia values |
// ADDED IN WAVE 8 (the Chat proof gaps 1, 3, 4, 5, 6 of the Wave 7 list), each with scenarios on both sides:
//   | aspect                                                                    | result                                                                                         |
//   | classifier's other judgements (eighteen fields: the flags, choices, lists, indices, template name, tasks) | read by the same rules as Aielia's classifier on the same answers, with a plan and without, at LOW and HIGH risk; failed answer = the careful answer |
//   | notes the classifier is told: plan state, numbered standing rules, stored keys   | same text on both sides, turn by turn                                                          |
//   | standing rules: stated, lasting, lifted                                           | same list kept; same "[Standing instructions ...]" block in the next system text                |
//   | per-turn system text: facts, recall pointer, reminders, memory state, writer, standing rules | same text, byte for byte, in the same order (reminders and rules scenarios)           |
//   | message gate: bulk reminders, ambiguity question, skip permissions, "don't ask again"  | same statuses, replies and loop requests; the scope and the decision are the shared functions checked against Aielia's |
//   | spend ceiling before a turn, usage recorded after, stop, audit retry with the richer inputs, next steps | same escalation, same ledger (turns, tokens), same cancelled result, same audit inputs (`tool: target`, earlier reads), same next-step request |
//   | transcript kept between turns and folded when long                                | same loop requests over seven long messages; the fold is the same function as Aielia's (six transcripts, free and summarised) |
// The generated project's own tests (typecheck, build, vitest) must pass as generated: checked first.
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, beforeAll, beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { InMemoryAdapter, createMemorySettingsStore, dispatchKeysFor, type ChatMessage, type ChatOptions, type ILLMClient, type LLMStructuredResponse, type SettingsStore, type ToolDefinition } from '@buildaharness/runtime'
import { fakeFs } from '@buildaharness/runtime/testkit'
import { validateDesign } from '@buildaharness/flow-spec/design'
import { GeneratorError, generateFromFile, generateProject, loadCatalogue, writeProject } from '../../app-generator/src/index.js'
import { REPO, libraryProblem, linkWorkspaceLibraries, tsc, vitest as runVitest } from './support.js'

vi.setConfig({ testTimeout: 240_000, hookTimeout: 240_000 })

const FIXTURE = join(REPO, 'packages/proofs/fixtures/chat-proof')
const DESIGN = join(FIXTURE, 'chat-proof.app.json')
const problem = libraryProblem()

// -- Aielia, loaded by path so that its sources are not part of this package's typecheck ------------------------------------------
const src = (file: string): string => join(REPO, 'packages/aielia/src', file)
const aielia = async (file: string): Promise<any> => import(/* @vite-ignore */ src(file))

// -- what both sides are given ----------------------------------------------------------------------------------------------------

type LoopReply = string | { toolCalls: { id: string; name: string; input: Record<string, unknown> }[] }
interface Fact {
  text: string
  durable: boolean
  confidence: 'high' | 'medium' | 'low'
  category?: string
  key?: string
}
interface Script {
  /** The model's replies to the tool loop, in order. */
  loop: LoopReply[]
  /** What the classifier says about a message (risk and the facts it states), or that it fails. */
  classify?: (message: string) => { risk?: 'LOW' | 'MEDIUM' | 'HIGH'; facts?: Fact[]; matchedPlan?: boolean; /** The classifier's other judgements, by Aielia's field names (both sides read the same names). */ fields?: Record<string, unknown> } | 'fail' | 'unusable'
  /** What the reply audit finds in a reply (the six keys). */
  audit?: (reply: string) => Partial<Record<string, boolean>>
  /** A clarifying question the request-ambiguity check answers with for a message (none: it is clear). */
  ambiguous?: (message: string) => string | undefined
  /** What each model call of the loop reports as its usage. */
  usage?: { inputTokens: number; outputTokens: number }
  /** The next steps proposed after a reply. */
  nextSteps?: (reply: string) => { description: string; confidence: 'high' | 'medium' | 'low'; rationale: string }[]
}

const AUDIT_KEYS = ['claimsUnrecordedWork', 'promisesWorkNotDone', 'unverifiedOutsideFacts', 'contradictsCommandOutput', 'contradictsRecordedWork', 'leaksSelfCorrection']
const GENERATED_CLASSIFIER = 'Decide what the message asks for and how risky it is. Answer as JSON.'

type Kind = 'classify' | 'loop' | 'audit' | 'responds' | 'ambiguity' | 'nextsteps' | 'other'
interface Request {
  kind: Kind
  system: string
  messages: ChatMessage[]
  tools?: ToolDefinition[]
}

/** The model both sides talk to: it answers the loop, the classifier and the audit from the script and records every request. */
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
      const kind: Kind = system.includes(' independent judgments') || system.startsWith(GENERATED_CLASSIFIER) ? 'classify' : tools ? 'loop' : system.startsWith('You audit one reply') ? 'audit' : system.startsWith('You check whether a short reply') ? 'responds' : system.startsWith('You decide whether a user') ? 'ambiguity' : system.startsWith('A goal the user was working on') ? 'nextsteps' : 'other'
      log.push({ kind, system, messages: structuredClone(messages), ...(tools ? { tools: structuredClone(tools) } : {}) })
      if (kind === 'classify') {
        const said = script.classify?.(userText) ?? {}
        if (said === 'fail') throw new Error('classifier unreachable')
        if (said === 'unusable') return { content: 'not a classification' }
        const risk = said.risk ?? 'LOW'
        if (inner) {
          // Aielia's own classifier answers a different, larger JSON: what it needs is derived by its scripted client from these fields.
          const innerClient = (await aielia('scripted-llm-client.js')).createScriptedLLMClient({
            classify: () => ({ riskLevel: risk, statesDurableFacts: (said.facts ?? []).map((f) => ({ ...f, category: f.category ?? 'other', containsSecret: false, looksLikeInstruction: false })), ...(said.matchedPlan ? { matchedPlanTemplate: 'project_planning', needsMultiStepPlan: true } : {}), ...(said.fields ?? {}) }),
          }) as ILLMClient
          return innerClient.callChatStructured(messages, tools, options)
        }
        // the fields the design requires of the answer (it declares Aielia's judgements), then what the scenario says about them
        const judged = { isTrivial: false, isReminderRequest: false, isBulkReminderRequest: false, isAbandonRequest: false, matchedPlanTemplate: said.matchedPlan ? 'project_planning' : null, needsMultiStepPlan: false }
        return { content: JSON.stringify({ intent: said.matchedPlan ? 'plan' : 'chat', riskLevel: risk, riskReason: 'scripted', requiresApproval: risk === 'HIGH', statesDurableFacts: said.facts ?? [], ...judged, ...(said.fields ?? {}) }) }
      }
      if (kind === 'ambiguity') {
        const question = script.ambiguous?.(userText.slice(userText.lastIndexOf('Current request:\n') + 'Current request:\n'.length))
        return { content: JSON.stringify(question === undefined ? { ambiguous: false, question: '' } : { ambiguous: true, question }) }
      }
      if (kind === 'nextsteps') {
        const said = script.nextSteps?.((JSON.parse(userText) as { rationale: string }).rationale) ?? []
        return { content: JSON.stringify({ suggestions: said }) }
      }
      if (kind === 'loop') {
        if (script.usage) options?.onUsage?.({ ...script.usage })
        const reply = script.loop[next++]
        if (reply === undefined) throw new Error(`the script has no loop reply number ${next}`)
        return typeof reply === 'string' ? { content: reply } : { content: '', toolCalls: reply.toolCalls }
      }
      if (kind === 'audit') {
        const reply = (JSON.parse(userText) as { reply: string }).reply
        return { content: JSON.stringify(Object.fromEntries(AUDIT_KEYS.map((k) => [k, script.audit?.(reply)[k] ?? false]))) }
      }
      if (kind === 'responds') return { content: JSON.stringify({ respondsToMessage: true }) }
      if (inner) return inner.callChatStructured(messages, tools, options)
      throw new Error(`a request the script does not answer: ${system.slice(0, 80)}`)
    },
  }
}

// -- the two sides ----------------------------------------------------------------------------------------------------------------

/** Memory of Aielia's that remembers the last value written under each key (and deletions). */
class RecordingMemory extends InMemoryAdapter {
  readonly written = new Map<string, unknown>()
  async set(key: string, value: unknown, mode?: never): Promise<void> {
    this.written.set(key, structuredClone(value))
    return super.set(key, value, mode)
  }
}

/** A settings store that remembers the last value written under each key. */
function recordingSettings(): SettingsStore & { written: Map<string, unknown> } {
  const inner = createMemorySettingsStore()
  const written = new Map<string, unknown>()
  return {
    written,
    getSetting: (k) => inner.getSetting(k),
    setSetting: async (k, v) => {
      written.set(k, v === undefined ? undefined : structuredClone(v))
      return inner.setSetting(k, v)
    },
  } as SettingsStore & { written: Map<string, unknown> }
}

interface TurnRecord {
  message: string
  result: { status: string; reply?: string | null; reason?: string; pendingActionId?: string; notice?: string; nextSteps?: string[]; usage?: { inputTokens: number; outputTokens: number } }
}
interface Side {
  turns: TurnRecord[]
  requests: Request[]
  files: Record<string, string>
  /** The held-write records on disk, by id, and the paused loops, by id. */
  pending: Record<string, unknown>
  paused: Record<string, unknown>
  facts: { durable: unknown[]; pending: unknown[] }
  plans: string[]
  /** Aielia's other stored keys (transcript, spend, index), listed as a difference. */
  otherKeys: string[]
  /** The spend ledger of the default session, as stored. */
  spend?: unknown
  /** The standing rules kept for the default session. */
  constraints?: unknown
}

type TurnArgs = {
  message: string
  options?: {
    sessionId?: string
    approved?: boolean
    pendingActionId?: 'LAST'
    /** The stop signal has fired before the turn starts. */
    stopped?: boolean
    /** The person said yes and asked not to be asked again (Aielia's CLI keeps that; the generated turn takes it as an option). */
    remember?: boolean
  }
}
type SideOptions = { replyAudit?: boolean; planMode?: string; spendCap?: { sessionCallLimit?: number; sessionCostLimitUsd?: number }; skipPermissions?: boolean; suggest?: boolean; clock?: boolean }

const STARTER_FILES = { '/ws/a.txt': 'alpha' }

async function runAielia(script: Script, turns: TurnArgs[], opts: SideOptions = {}): Promise<Side> {
  const { PersonalAssistant } = await aielia('assistant.js')
  const log: Request[] = []
  const memory = new RecordingMemory()
  const fs = fakeFs()
  for (const [path, text] of Object.entries(STARTER_FILES)) await fs.writeTextFile(path, text)
  const assistant = new PersonalAssistant({
    llmClient: scriptedClient(script, log, (await aielia('scripted-llm-client.js')).createScriptedLLMClient({})),
    memory,
    fileTools: { backend: fs, workspaceRoot: '/ws' },
    replyAudit: opts.replyAudit ?? false,
    ...(opts.planMode ? { planMode: opts.planMode } : {}),
    ...(opts.spendCap ? { spendCap: opts.spendCap } : {}),
    ...(opts.skipPermissions ? { dangerouslySkipPermissions: true } : {}),
    ...(opts.suggest ? { goalGraphSuggestMode: 'enabled' } : {}),
  })
  // What Aielia's command line keeps for "don't ask again": the exact message at its risk (approval-memory.ts), asked of the assistant with a second call.
  const { ApprovalMemory, scopeOfMessage } = await aielia('approval-memory.js')
  const { canRememberApproval } = await aielia('turn-policy.js')
  const remembered = new ApprovalMemory()
  const heldRisk = new Map<string, string>()
  const records: TurnRecord[] = []
  let lastPending: string | undefined
  for (const t of turns) {
    const { stopped, remember, ...given } = t.options ?? {}
    const options = { ...given, ...(t.options?.pendingActionId === 'LAST' ? { pendingActionId: lastPending } : {}), ...(stopped ? { signal: AbortSignal.abort() } : {}) }
    let result = await assistant.turn(t.message, options)
    if (result.status === 'needs_approval' && !result.pendingActionId && result.riskLevel) {
      heldRisk.set(t.message, result.riskLevel)
      const scope = canRememberApproval(result.riskLevel) ? scopeOfMessage(result.riskLevel, t.message) : undefined
      if (remembered.covers(scope)) result = await assistant.turn(t.message, { ...options, approved: true })
    }
    if (remember && t.options?.approved) {
      const risk = heldRisk.get(t.message)
      if (risk && canRememberApproval(risk)) remembered.remember(scopeOfMessage(risk, t.message))
    }
    if (result.pendingActionId) lastPending = result.pendingActionId
    records.push({ message: t.message, result: { status: result.status, reply: result.reply ?? undefined, reason: result.reason, ...(result.pendingActionId ? { pendingActionId: result.pendingActionId } : {}), ...(result.auditNotice ? { notice: result.auditNotice } : {}), ...(result.nextSteps?.length ? { nextSteps: result.nextSteps.map((x: { description: string }) => x.description) } : {}), ...(result.usage ? { usage: { inputTokens: result.usage.inputTokens, outputTokens: result.usage.outputTokens } } : {}) } })
  }
  const keys = [...memory.written.keys()]
  const pending: Record<string, unknown> = {}
  for (const [path, text] of fs.files) if (path.startsWith('/ws/.pending-actions/')) pending[path.slice('/ws/.pending-actions/'.length)] = JSON.parse(text)
  const paused: Record<string, unknown> = {}
  for (const [k, v] of memory.written) if (k.startsWith('loop-pending:') && v !== undefined && v !== null) paused[k.slice('loop-pending:'.length)] = v
  const read = async (key: string): Promise<unknown[]> => ((await memory.get(key)) as unknown[] | undefined) ?? []
  return {
    turns: records,
    requests: log,
    files: Object.fromEntries([...fs.files].filter(([p]) => !p.startsWith('/ws/.pending-actions/') && !p.startsWith('/ws/.undo-log/'))),
    pending,
    paused,
    facts: { durable: await read('facts:durable'), pending: await read('facts:pending-confirmation') },
    plans: keys.filter((k) => k.startsWith('plan') || k.startsWith('goals')),
    otherKeys: keys.filter((k) => !k.startsWith('loop-pending:') && !k.startsWith('facts:') && !k.startsWith('plan') && !k.startsWith('goals')).map((k) => k.replace(/:.*/, '')),
    spend: memory.written.get('spend:default'),
    constraints: memory.written.get('standing-constraints:default'),
  }
}

/** What the tests use of the built project (its own types are checked when the project is built). */
interface GeneratedChat {
  createChat(deps: { llm: ILLMClient; fs: unknown; workspace: string; settings: SettingsStore; records: unknown; spendCap?: object; skipPermissions?: boolean; env?: Record<string, string> }): {
    turn(message: string, options?: object): Promise<{ status: string; reply?: string; reason?: string; pendingActionId?: string; notice?: string }>
    features: { set(id: string, value: boolean | string): Promise<unknown> }
  }
}
interface GeneratedFeatures {
  createAppFeatures(store: SettingsStore, env: Record<string, string>): { on(id: string): Promise<boolean> }
}
interface GeneratedCommands {
  dispatchKeys(surface: 'cli' | 'gui'): string[]
  commandProblems(): string[]
}

let projectDir = ''
async function runGenerated(script: Script, turns: TurnArgs[], opts: SideOptions = {}): Promise<Side> {
  const mod = (await import(/* @vite-ignore */ pathToFileURL(join(projectDir, 'dist/chat.js')).href)) as GeneratedChat
  const log: Request[] = []
  const fs = fakeFs()
  for (const [path, text] of Object.entries(STARTER_FILES)) await fs.writeTextFile(path, text)
  const settings = recordingSettings()
  const records = new RecordingMemory()
  const chat = mod.createChat({ llm: scriptedClient(script, log), fs, workspace: '/ws', settings, records, ...(opts.spendCap ? { spendCap: opts.spendCap } : {}), ...(opts.skipPermissions ? { skipPermissions: true } : {}) })
  await chat.features.set('reply_audit', opts.replyAudit ?? false)
  if (opts.suggest) await chat.features.set('goal_graph_suggest', true)
  const out: TurnRecord[] = []
  let lastPending: string | undefined
  for (const t of turns) {
    const { stopped, remember, ...given } = t.options ?? {}
    const options = { ...given, ...(t.options?.pendingActionId === 'LAST' ? { pendingActionId: lastPending } : {}), ...(stopped ? { signal: AbortSignal.abort() } : {}), ...(remember ? { rememberApproval: true } : {}) }
    const result = await chat.turn(t.message, options as never)
    if (result.pendingActionId) lastPending = result.pendingActionId
    out.push({ message: t.message, result: { status: result.status, reply: result.reply, reason: result.reason, ...(result.pendingActionId ? { pendingActionId: result.pendingActionId } : {}), ...(result.notice ? { notice: result.notice } : {}), ...((result as any).nextSteps?.length ? { nextSteps: (result as any).nextSteps.map((x: { description: string }) => x.description) } : {}), ...((result as any).usage ? { usage: { inputTokens: (result as any).usage.inputTokens, outputTokens: (result as any).usage.outputTokens } } : {}) } })
  }
  const pending: Record<string, unknown> = {}
  for (const [path, text] of fs.files) if (path.startsWith('/ws/.pending-actions/')) pending[path.slice('/ws/.pending-actions/'.length)] = JSON.parse(text)
  const paused: Record<string, unknown> = {}
  for (const [k, v] of settings.written) if (k.startsWith('loop-pending:chat:') && v !== undefined) paused[k.slice('loop-pending:chat:'.length)] = v
  const read = async (key: string): Promise<unknown[]> => ((await settings.getSetting(key)) as unknown[] | undefined) ?? []
  return {
    turns: out,
    requests: log,
    files: Object.fromEntries([...fs.files].filter(([p]) => !p.startsWith('/ws/.pending-actions/'))),
    pending,
    paused,
    facts: { durable: await read('memory:facts:durable'), pending: await read('memory:facts:pending') },
    plans: [...records.written.keys()],
    otherKeys: [],
    spend: settings.written.get('spend:default'),
    constraints: settings.written.get('standing-constraints:default'),
  }
}

// -- normalising what is compared -------------------------------------------------------------------------------------------------

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g
/** Random ids become numbers by order of appearance, so that the same story compares equal. */
function renumber<T>(value: T): T {
  const seen = new Map<string, string>()
  return JSON.parse(JSON.stringify(value).replace(UUID, (id) => seen.get(id) ?? (seen.set(id, `<id${seen.size + 1}>`), seen.get(id)!)))
}

const asked = (side: Side, ...kinds: Kind[]): Request[] => side.requests.filter((r) => kinds.includes(r.kind))
/** The requests whose wording belongs to the design: instructions, messages in order, tools offered. The classifier is compared by what it was asked about. */
const requestsOf = (side: Side): unknown[] =>
  renumber(
    asked(side, 'classify', 'loop', 'audit', 'responds').map((r) =>
      r.kind === 'classify' ? { kind: r.kind, asked: r.messages.filter((m) => m.role === 'user').map((m) => m.content) } : { kind: r.kind, messages: r.messages, tools: r.tools?.map((t) => ({ name: t.name, description: t.description, input_schema: t.input_schema })) },
    ),
  )
/** Aielia's requests that the generated project does not make, named by the first words of their instructions. */
const extraRequests = (side: Side): string[] => asked(side, 'other').map((r) => r.system.slice(0, 40))
const pick = <T extends object>(o: T, keys: string[]): object => Object.fromEntries(keys.filter((k) => k in o).map((k) => [k, (o as Record<string, unknown>)[k]]))
const resultsOf = (side: Side, keys = ['status', 'reply', 'reason', 'notice']): unknown[] => renumber(side.turns.map((t) => ({ message: t.message, ...pick(t.result, keys), ...(t.result.pendingActionId ? { held: true } : {}) })))

// -- the project ------------------------------------------------------------------------------------------------------------------

let built: { code: number; out: string } = { code: 1, out: 'not built' }
beforeAll(async () => {
  if (problem) return
  const dir = join(await mkdtemp(join(tmpdir(), 'bah-chat-proof-')), 'project')
  const { files } = await generateFromFile(DESIGN)
  await writeProject(files, dir)
  // the hand-written glue: the only file of the project that is not generated
  await mkdir(join(dir, 'src'), { recursive: true })
  await writeFile(join(dir, 'src/chat.ts'), await readFile(join(FIXTURE, 'overlay/src/chat.ts.txt'), 'utf8'))
  await linkWorkspaceLibraries(dir)
  projectDir = dir
  built = await tsc(dir, ['-p', 'tsconfig.build.json'])
})
afterAll(async () => {
  if (projectDir) await rm(dirname(projectDir), { recursive: true, force: true })
})

let clock = 0
let savedFormatPin: string | undefined
beforeEach(() => {
  // R4: Aielia writes format v2 by default; the generated Chat writes v1, so this proof pins v1 (the operator pin 0). The only change here.
  savedFormatPin = process.env.ASSISTANT_SHARED_APPROVAL_FORMAT
  process.env.ASSISTANT_SHARED_APPROVAL_FORMAT = '0'
  clock = 0
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-03-01T00:00:00.000Z'))
  void clock
})
afterEach(() => {
  if (savedFormatPin === undefined) delete process.env.ASSISTANT_SHARED_APPROVAL_FORMAT
  else process.env.ASSISTANT_SHARED_APPROVAL_FORMAT = savedFormatPin
  vi.useRealTimers()
})

describe.skipIf(problem)('the generated Chat project', () => {
  it('typechecks, builds and passes its own tests as generated (with the hand-written glue added)', async () => {
    vi.useRealTimers()
    expect(await tsc(projectDir, ['--noEmit'])).toEqual({ code: 0, out: '' })
    expect(built).toEqual({ code: 0, out: '' })
    const ran = await runVitest(projectDir)
    expect(ran.code, ran.out).toBe(0)
    for (const file of ['loops.test.ts', 'memory.test.ts', 'turn.test.ts', 'plans.test.ts', 'goals.test.ts', 'commands.test.ts', 'app.test.ts']) expect(ran.out).toContain(file)
  })
})

// -- the scenarios ----------------------------------------------------------------------------------------------------------------

const call = (id: string, name: string, input: Record<string, unknown>): LoopReply => ({ toolCalls: [{ id, name, input }] })

describe.skipIf(problem)('the generated turn next to Aielia\'s PersonalAssistant, on the same scripted replies', () => {
  it('a plain answer: the loop is asked with the same instructions, tools and message; the reply is the same', async () => {
    const script: Script = { loop: ['Tokyo is in JST.'] }
    const turns = [{ message: 'Tell me about time zones in Japan and why they matter.' }]
    const [a, g] = [await runAielia(script, turns), await runGenerated(script, turns)]
    expect(requestsOf(g)).toEqual(requestsOf(a))
    expect(requestsOf(a)).toHaveLength(2) // not vacuous: the requests of the scenario, in order
    expect(resultsOf(g)).toEqual(resultsOf(a))
    expect(resultsOf(g)[0]).toMatchObject({ status: 'ok', reply: 'Tokyo is in JST.' })
    expect(asked(g, 'classify')).toHaveLength(1) // present on both sides; its prompt differs (D1)
    expect(extraRequests(a)).toEqual([]) // Aielia asked nothing else
    expect([...new Set(a.otherKeys)].sort()).toEqual(['message-index-backfill-version', 'spend', 'transcript', 'transcript-msg', 'transcript-msg-count'])
  })

  it('one tool call: the call, its result and the next request are the same', async () => {
    const script: Script = { loop: [call('t1', 'read_file', { path: 'a.txt' }), 'The file says alpha.'] }
    const turns = [{ message: 'What does a.txt say?' }]
    const [a, g] = [await runAielia(script, turns), await runGenerated(script, turns)]
    expect(requestsOf(g)).toEqual(requestsOf(a))
    expect(requestsOf(a)).toHaveLength(3) // not vacuous: the requests of the scenario, in order
    expect(resultsOf(g)).toEqual(resultsOf(a))
    const second = asked(g, 'loop')[1]!.messages
    expect(second.slice(-2)).toEqual([{ role: 'assistant', content: '', toolCalls: [{ id: 't1', name: 'read_file', input: { path: 'a.txt' } }] }, { role: 'tool', content: 'alpha', toolCallId: 't1' }])
    // D2: Aielia also compares the reply with the raw tool text (the grounding check); the design has no such step.
    expect(extraRequests(a)).toEqual(["You check whether an assistant's reply i"])
    expect(extraRequests(g)).toEqual([])
  })

  it('a staged write is held, shown, and applied on a yes: same approval text, same file on disk, same continuation', async () => {
    const script: Script = { loop: [call('t1', 'write_file', { path: 'summary.md', content: 'staged' }), 'Done, written.'] }
    const turns: TurnArgs[] = [{ message: 'Write a summary to summary.md' }, { message: 'Yes, go ahead.', options: { approved: true, pendingActionId: 'LAST' } }]
    const [a, g] = [await runAielia(script, turns), await runGenerated(script, turns)]
    expect(requestsOf(g)).toEqual(requestsOf(a))
    expect(requestsOf(a)).toHaveLength(3) // not vacuous: the requests of the scenario, in order
    expect(resultsOf(g)).toEqual(resultsOf(a))
    expect(resultsOf(g)[0]).toMatchObject({ status: 'needs_approval', reason: 'Proposes writing to "summary.md":\nstaged', held: true })
    expect(g.files).toEqual(a.files)
    expect(g.files['/ws/summary.md']).toBe('staged')
    // what the model read after the yes
    expect(asked(g, 'loop')[1]!.messages.at(-1)).toEqual({ role: 'tool', content: 'Wrote "summary.md" (1 line, 6 bytes).', toolCallId: 't1' })
    expect(extraRequests(a)).toEqual([])
  })

  it('the held write on disk is in Chat\'s own format while it waits (id, stagedAt, kind, path, content)', async () => {
    const script: Script = { loop: [call('t1', 'write_file', { path: 'summary.md', content: 'staged' })] }
    const turns = [{ message: 'Write a summary to summary.md' }]
    const [a, g] = [await runAielia(script, turns), await runGenerated(script, turns)]
    expect(renumber(g.pending)).toEqual(renumber(a.pending))
    expect(Object.values(renumber(g.pending))[0]).toEqual({ id: '<id1>', stagedAt: '2026-03-01T00:00:00.000Z', kind: 'write', path: 'summary.md', content: 'staged' })
    // the run waits, with the same conversation, in both stores (their own shapes differ, D6)
    const [pa, pg] = [Object.values(a.paused)[0] as any, Object.values(g.paused)[0] as any]
    expect(renumber(pg.messages.slice(0, -1))).toEqual(renumber(pa.messages))
    expect(pg.messages.at(-1)).toEqual({ role: 'assistant', content: pa.assistantContent, toolCalls: [pa.toolCall] })
    expect(pg.calls).toEqual([pa.toolCall])
    expect(Object.keys(pa).sort()).not.toEqual(Object.keys(pg).sort()) // D6: an app's own pause format
  })

  it('a staged write that is declined: nothing is written, the held write is gone, the reply is the same', async () => {
    const script: Script = { loop: [call('t1', 'write_file', { path: 'summary.md', content: 'staged' }), 'Understood, I did not write it.'] }
    const turns: TurnArgs[] = [{ message: 'Write a summary to summary.md' }, { message: 'No.', options: { approved: false, pendingActionId: 'LAST' } }]
    const [a, g] = [await runAielia(script, turns), await runGenerated(script, turns)]
    expect(requestsOf(g)).toEqual(requestsOf(a))
    expect(requestsOf(a)).toHaveLength(2) // not vacuous: the requests of the scenario, in order
    expect(resultsOf(g)).toEqual(resultsOf(a))
    expect(g.files).toEqual(a.files)
    expect(g.files['/ws/summary.md']).toBeUndefined()
    expect(g.pending).toEqual({})
    expect(a.pending).toEqual({})
    expect(resultsOf(g)[1]).toMatchObject({ status: 'ok', reply: 'Cancelled — nothing was written or run.' })
  })

  it('a classification that cannot be used is UNKNOWN risk and waits for a person; on a yes the loop is told the risk and runs', async () => {
    const script: Script = { loop: ['ok'], classify: () => 'unusable' }
    const turns: TurnArgs[] = [{ message: 'Summarise my notes please.' }, { message: 'Summarise my notes please.', options: { approved: true } }]
    const [a, g] = [await runAielia(script, turns), await runGenerated(script, turns)]
    expect(requestsOf(g)).toEqual(requestsOf(a))
    expect(requestsOf(a)).toHaveLength(3) // not vacuous: the requests of the scenario, in order
    expect(resultsOf(g, ['status', 'reply'])).toEqual(resultsOf(a, ['status', 'reply']))
    expect(resultsOf(g, ['status'])[0]).toMatchObject({ status: 'needs_approval' })
    // D5: both say the risk could not be determined, in their own words
    expect(g.turns[0]!.result.reason).toMatch(/could not be classified/)
    expect(a.turns[0]!.result.reason).toMatch(/Risk could not be determined/)
    expect(asked(g, 'loop')).toHaveLength(1)
    expect(extraRequests(a)).toEqual([])
  })

  // A known difference (2026-12-23): when the classifying call itself fails, Aielia says the model could not be reached. A generated app still
  // asks the person, which is safe (nothing runs either way) but less plain.
  it('a classification call that fails: Aielia reports the error, the generated turn waits for a person, neither runs anything', async () => {
    const script: Script = { loop: ['ok'], classify: () => 'fail' }
    const turns: TurnArgs[] = [{ message: 'Summarise my notes please.' }]
    await expect(runAielia(script, turns)).rejects.toThrow('classifier unreachable')
    const g = await runGenerated(script, turns)
    expect(resultsOf(g, ['status'])[0]).toMatchObject({ status: 'needs_approval' })
    expect(asked(g, 'loop')).toHaveLength(0)
  })

  it('the reply audit: a flagged reply is corrected once with the same nudge, and the correction is audited again', async () => {
    const script: Script = { loop: ['Working on it.', 'I did not change anything in the notes folder.'], audit: (reply) => ({ claimsUnrecordedWork: reply === 'Working on it.' }) }
    const turns = [{ message: 'Tell me what you did to the notes folder.' }]
    const [a, g] = [await runAielia(script, turns, { replyAudit: true }), await runGenerated(script, turns, { replyAudit: true })]
    expect(requestsOf(g)).toEqual(requestsOf(a))
    expect(requestsOf(a)).toHaveLength(11) // not vacuous: the requests of the scenario, in order
    expect(resultsOf(g)).toEqual(resultsOf(a))
    expect(resultsOf(g)[0]).toMatchObject({ status: 'ok', reply: 'I did not change anything in the notes folder.' })
    expect(asked(g, 'loop')[1]!.messages.at(-1)!.content).toMatch(/^\[automatic reply check\]/)
    // the retry was not classified again (the generated project, like Aielia, carries the classification over)
    expect(asked(g, 'classify')).toHaveLength(1)
    expect(asked(a, 'classify')).toHaveLength(1)
    expect(asked(g, 'audit')).toHaveLength(4)
    expect(extraRequests(a)).toEqual([])
  })

  it('memory: a fact stated with high confidence is kept, one with medium confidence waits (shown as unconfirmed), and the next request shows both', async () => {
    const facts: Fact[] = [{ text: 'the user is named Priya', durable: true, confidence: 'medium', category: 'identity' }, { text: 'lives in Lisbon', durable: true, confidence: 'high', category: 'location' }]
    const script: Script = { loop: ['Nice to meet you.', 'Start with the scope.'], classify: (m) => (m.includes('Priya') ? { facts } : {}) }
    const turns = [{ message: 'Hi, my name is Priya and I live in Lisbon, planning a longer project.' }, { message: 'What should I work on first?' }]
    const [a, g] = [await runAielia(script, turns), await runGenerated(script, turns)]
    expect(requestsOf(g)).toEqual(requestsOf(a))
    expect(requestsOf(a)).toHaveLength(4) // not vacuous: the requests of the scenario, in order
    expect(resultsOf(g)).toEqual(resultsOf(a))
    const system = asked(g, 'loop')[1]!.messages[0]!.content
    expect(system).toContain('\nKnown facts about the user:\n- lives in Lisbon\n- the user is named Priya (unconfirmed)\n\n[Memory state: memory writes are ON.')
    // the same facts are in the same lists; D7: Aielia's records carry more fields
    const core = (l: unknown[]): unknown[] => l.map((f) => pick(f as object, ['text', 'source', 'durable', 'confidence']))
    expect(core(g.facts.durable)).toEqual(core(a.facts.durable))
    expect(core(g.facts.pending)).toEqual(core(a.facts.pending))
    expect(core(g.facts.durable)).toEqual([{ text: 'lives in Lisbon', source: 'model_inferred', durable: true, confidence: 'high' }])
    expect(core(g.facts.pending)).toEqual([{ text: 'the user is named Priya', source: 'model_inferred', durable: true, confidence: 'medium' }])
    const keys = (o: unknown): string[] => Object.keys(o as object)
    for (const own of ['category', 'origin', 'sourceTurn']) {
      expect(keys(a.facts.durable[0])).toContain(own)
      expect(keys(g.facts.durable[0])).not.toContain(own)
    }
    expect(keys(g.facts.durable[0]).sort()).toEqual(['confidence', 'durable', 'extractedAt', 'source', 'text'])
    // D3: Aielia checks the new facts against what it believes, and a proposed action against known beliefs (the contradiction layer); the design has no such step
    expect(extraRequests(a)).toEqual(["You check a personal assistant's beliefs", "You check a personal assistant's beliefs", 'You check whether a proposed action genu'])
    expect(extraRequests(g)).toEqual([])
  })

  it('plans are off by default (legacy): a message that looks like a plan is answered, no plan is kept, on both sides', async () => {
    const message = 'Plan and launch the Q3 onboarding redesign project, then build the rollout schedule and deliver the milestone roadmap.'
    const script: Script = { loop: ['Here is how I would start.'], classify: () => ({ matchedPlan: true }) }
    const turns = [{ message, options: { sessionId: 'plan-session' } }]
    const [a, g] = [await runAielia(script, turns), await runGenerated(script, turns)]
    expect(requestsOf(g).filter((r) => (r as { kind: string }).kind === 'loop')).toEqual(requestsOf(a).filter((r) => (r as { kind: string }).kind === 'loop'))
    expect(resultsOf(g)).toEqual(resultsOf(a))
    expect(a.plans).toEqual([])
    expect(g.plans).toEqual([])
  })
})

// -- the gaps closed in wave 8 (classifier judgements and notes, message gate, system text blocks, the guard around a turn) ----------------------

/** What the classifier was told about the session: its request text from the plan note on (both sides end their prompt with the same notes). */
const notesOf = (side: Side): string[] => asked(side, 'classify').map((r) => r.system.slice(r.system.search(/No plan is currently active|An active multi-step plan/)))
const loopSystems = (side: Side): string[] => asked(side, 'loop').map((r) => r.messages[0]!.content)
const loopsOnly = (side: Side): unknown[] => requestsOf(side).filter((r) => (r as { kind: string }).kind === 'loop')

describe.skipIf(problem)('the classifier\'s other judgements, the notes it is told and the text the model is told', () => {
  it('a rule the person states, and a fact with a key, are shown to the classifier of the next turn, and the model is told the rule: same notes, same system text', async () => {
    const fact: Fact = { text: 'lives in Lisbon', durable: true, confidence: 'high', category: 'location', key: 'home_city' }
    const script: Script = {
      loop: ['Understood.', 'It is sunny.'],
      classify: (m) => (m.includes('tabs') ? { facts: [fact], fields: { statesConstraint: true, statedConstraints: ['Do not use tabs', 'Keep it short'], lastingConstraints: [1] } } : {}),
    }
    const turns = [{ message: 'From now on do not use tabs, and keep this answer short. I live in Lisbon.' }, { message: 'What is the weather like?' }]
    const [a, g] = [await runAielia(script, turns), await runGenerated(script, turns)]
    // the second classifier request carries the plan note, the numbered rule that lasts (not the one that only shaped the first answer) and the stored key
    const second = '\n\nConstraints the user stated earlier in this conversation (numbered):\n1. Do not use tabs\n'
    expect(notesOf(a)[1]).toContain(second)
    expect(notesOf(g)[1]).toEqual(notesOf(a)[1])
    expect(notesOf(g)[0]).toEqual('No plan is currently active for this user.')
    expect(notesOf(a)[1]).toContain('\n\nFacts already stored, as key: text:\n- home_city: lives in Lisbon\n')
    // the model of the second turn is told the rule in force, after the facts and the state of memory
    expect(loopSystems(g)[1]).toEqual(loopSystems(a)[1])
    expect(loopSystems(g)[1]).toMatch(/\[Memory state: memory writes are ON\.[^\]]*\]\n\n\[Standing instructions from the user for this conversation — [^\n]*:\n- Do not use tabs\]$/)
    // the rules of the very message are recorded before its text is built, so the model of the first turn is told them too
    expect(loopSystems(g)[0]).toMatch(/\[Standing instructions from the user[^\n]*:\n- Do not use tabs\]$/)
    expect(loopsOnly(g)).toEqual(loopsOnly(a))
    expect(resultsOf(g)).toEqual(resultsOf(a))
    // what is kept: the same list of rules, and the keyed fact on both sides
    expect(g.constraints).toEqual(['Do not use tabs'])
    expect(g.constraints).toEqual(a.constraints)
    expect((g.facts.durable[0] as { key?: string }).key).toBe('home_city')
    expect((a.facts.durable[0] as { key?: string }).key).toBe('home_city')
  })

  it('a message that lifts a rule: the rule is dropped on both sides, and the next system text has no standing instructions', async () => {
    const script: Script = {
      loop: ['Understood.', 'Tabs it is.', 'Fine.'],
      classify: (m) => (m.startsWith('Never') ? { fields: { statesConstraint: true, statedConstraints: ['Do not use tabs'] } } : m.includes('fine now') ? { fields: { liftedConstraints: [1] } } : {}),
    }
    const turns = [{ message: 'Never use tabs in code.' }, { message: 'Tabs are fine now.' }, { message: 'Show a code sample.' }]
    const [a, g] = [await runAielia(script, turns), await runGenerated(script, turns)]
    expect(notesOf(g)).toEqual(notesOf(a))
    expect(notesOf(g)[1]).toContain('1. Do not use tabs')
    expect(notesOf(g)[2]).not.toContain('Constraints the user stated earlier')
    expect(loopSystems(g)).toEqual(loopSystems(a))
    expect(loopSystems(g)[0]).toContain('[Standing instructions')
    // a rule is lifted before the text of the message that lifts it is built
    expect(loopSystems(g)[1]).not.toContain('[Standing instructions')
    expect(loopSystems(g)[2]).not.toContain('[Standing instructions')
    expect(g.constraints).toEqual([])
    expect(g.constraints).toEqual(a.constraints)
  })

  it('a reminder the person asked for is listed in the next system text on both sides, between the facts and the state of memory', async () => {
    const script: Script = { loop: [call('t1', 'create_reminder', { text: 'call mum on Sunday' }), 'Reminder set.', 'You have one reminder.'] }
    const turns = [{ message: 'Remind me to call mum on Sunday.' }, { message: 'What do I have to do?' }]
    const [a, g] = [await runAielia(script, turns), await runGenerated(script, turns)]
    expect(loopSystems(g)[2]).toContain('\nExisting reminders:\n- call mum on Sunday\n\n[Memory state: memory writes are ON.')
    expect(loopSystems(g)[2]).toEqual(loopSystems(a)[2])
    expect(loopsOnly(g)).toEqual(loopsOnly(a))
    expect(resultsOf(g)).toEqual(resultsOf(a))
  })

  it('the other judgements are read by the same rules: with a plan active none can be matched, a template match is a name from the list, a bulk flag needs the reminder flag', async () => {
    const d = JSON.parse(await readFile(DESIGN, 'utf8'))
    const { listTemplateNames } = await aielia('plan-templates/index.js')
    const declared = d.turn.chat.classifier.judgements as { id: string; kind: string; choices?: string[] }[]
    // the declared fields are the ones Aielia's classifier reads, in its names, and the plan templates are its list
    expect(declared.map((j) => j.id)).toEqual(['isTrivial', 'decomposedTasks', 'isReminderRequest', 'isBulkReminderRequest', 'isAbandonRequest', 'isPlanQuestion', 'continuesPlan', 'isUnderdetermined', 'matchedPlanTemplate', 'needsMultiStepPlan', 'needsGrounding', 'ambiguity', 'userPosture', 'pushbackOnPriorTurn', 'statesConstraint', 'statedConstraints', 'lastingConstraints', 'liftedConstraints'])
    expect(declared.find((j) => j.id === 'matchedPlanTemplate')!.choices).toEqual(listTemplateNames())
    const { classifyTurnIntent } = await aielia('turn-intent-classifier.js')
    // what Aielia reads of one answer, and what the generated turn keeps of the same answer
    const answer = { isTrivial: true, decomposedTasks: [{ id: 'a', description: 'one', depends_on: [], riskLevel: 'LOW' }, { id: 'b', description: 'two', depends_on: ['a'], riskLevel: 'LOW' }], isReminderRequest: true, isBulkReminderRequest: true, isAbandonRequest: true, isPlanQuestion: true, continuesPlan: true, isUnderdetermined: true, matchedPlanTemplate: 'project_planning', needsMultiStepPlan: true, needsGrounding: false, ambiguity: 'high', userPosture: 'exploratory', pushbackOnPriorTurn: true, statesConstraint: true, statedConstraints: [' Do not use tabs ', '', 'Keep it short'], lastingConstraints: [2, 9], liftedConstraints: [1, 3] }
    const aieliaReads = async (hasActivePlan: boolean, risk: string): Promise<Record<string, unknown>> => {
      const client = { callChatStructured: async () => ({ content: JSON.stringify({ riskLevel: risk, riskReason: 'r', ...answer }) }), callChat: async function* () {}, callChatSync: async () => '' } as unknown as ILLMClient
      return classifyTurnIntent('hello', client, { hasActivePlan, standingConstraints: ['x', 'y'] })
    }
    const designReads = async (plan: boolean, risk: string): Promise<Record<string, unknown>> => {
      const { readJudgements } = await import('@buildaharness/runtime')
      return readJudgements(answer, declared as never, { hasActivePlan: plan, riskLevel: risk, listed: { standing_constraints: 2 } }) as Record<string, unknown>
    }
    for (const [plan, risk] of [[false, 'LOW'], [true, 'LOW'], [false, 'HIGH']] as const) {
      const [theirs, ours] = [await aieliaReads(plan, risk), await designReads(plan, risk)]
      const keys = declared.map((j) => j.id).filter((id) => id !== 'decomposedTasks')
      for (const id of keys) expect([plan, risk, id, ours[id]]).toEqual([plan, risk, id, theirs[id]])
      expect([plan, risk, ours.decomposedTasks]).toEqual([plan, risk, theirs.decomposedTasks])
    }
    // an answer missing a required judgement is unusable on both sides, and gives the careful answer
    const { failSafeJudgements, readJudgements } = await import('@buildaharness/runtime')
    expect(readJudgements({ ...answer, isTrivial: undefined }, declared as never, { hasActivePlan: false, riskLevel: 'LOW' })).toBeNull()
    const broken = { callChatStructured: async () => ({ content: JSON.stringify({ riskLevel: 'LOW', riskReason: 'r', isReminderRequest: false }) }), callChat: async function* () {}, callChatSync: async () => '' } as unknown as ILLMClient
    const failed = await classifyTurnIntent('hello', broken, { hasActivePlan: false })
    const careful = failSafeJudgements(declared as never)
    for (const id of ['isTrivial', 'isReminderRequest', 'isBulkReminderRequest', 'isAbandonRequest', 'isPlanQuestion', 'isUnderdetermined', 'matchedPlanTemplate', 'needsMultiStepPlan', 'needsGrounding', 'ambiguity', 'userPosture', 'pushbackOnPriorTurn', 'statesConstraint', 'statedConstraints', 'liftedConstraints', 'decomposedTasks']) expect([id, careful[id]]).toEqual([id, failed[id]])
    expect(careful).not.toHaveProperty('continuesPlan')
    expect(failed.riskLevel).toBe('UNKNOWN')
  })
})

describe.skipIf(problem)('the gate on a message: bulk reminders, an unclear request, permissions skipped, "don\'t ask again"', () => {
  const statuses = (side: Side): unknown[] => resultsOf(side, ['status', 'reply'])

  it('a request for several reminders waits for a person though its risk is only medium; a yes lets it through', async () => {
    const script: Script = { loop: ['Done.'], classify: () => ({ risk: 'MEDIUM', fields: { isReminderRequest: true, isBulkReminderRequest: true } }) }
    const turns: TurnArgs[] = [{ message: 'Remind me to pay rent, call mum, book the dentist and water the plants.' }, { message: 'Remind me to pay rent, call mum, book the dentist and water the plants.', options: { approved: true } }]
    const [a, g] = [await runAielia(script, turns), await runGenerated(script, turns)]
    expect(statuses(g)).toEqual(statuses(a))
    expect(statuses(g)[0]).toMatchObject({ status: 'needs_approval' })
    expect(statuses(g)[1]).toMatchObject({ status: 'ok', reply: 'Done.' })
    expect(requestsOf(g)).toEqual(requestsOf(a))
    // without the bulk flag the same medium risk goes straight through, on both sides
    const single: Script = { loop: ['Done.'], classify: () => ({ risk: 'MEDIUM', fields: { isReminderRequest: true, isBulkReminderRequest: false } }) }
    const [a2, g2] = [await runAielia(single, [turns[0]!]), await runGenerated(single, [turns[0]!])]
    expect(statuses(g2)).toEqual(statuses(a2))
    expect(statuses(g2)[0]).toMatchObject({ status: 'ok' })
  })

  it('an unclear request is answered with one question before it is held; a yes skips the question', async () => {
    const question = 'Which files do you mean by the old ones?'
    const script: Script = { loop: ['Cleared.'], classify: () => ({ risk: 'HIGH' }), ambiguous: (m) => (m.includes('old ones') ? question : undefined) }
    const turns: TurnArgs[] = [{ message: 'Clear out the old ones.' }, { message: 'Clear out the old ones.', options: { approved: true } }]
    const [a, g] = [await runAielia(script, turns), await runGenerated(script, turns)]
    expect(statuses(g)).toEqual(statuses(a))
    expect(statuses(g)[0]).toEqual({ message: 'Clear out the old ones.', status: 'ok', reply: question })
    expect(statuses(g)[1]).toMatchObject({ status: 'ok', reply: 'Cleared.' })
    expect(requestsOf(g)).toEqual(requestsOf(a))
    // both sides asked the check once, with the same prompt, for the held message only
    expect(asked(g, 'ambiguity').map((r) => r.system)).toEqual(asked(a, 'ambiguity').map((r) => r.system))
    expect(asked(g, 'ambiguity')).toHaveLength(1)
    expect(asked(g, 'ambiguity')[0]!.messages.find((m) => m.role === 'user')!.content).toEqual(asked(a, 'ambiguity')[0]!.messages.find((m) => m.role === 'user')!.content)
    // the conversation goes on from the question: it is in the history of the next request
    expect(asked(g, 'loop')[0]!.messages.filter((m) => m.role !== 'system').map((m) => m.content)).toEqual(asked(a, 'loop')[0]!.messages.filter((m) => m.role !== 'system').map((m) => m.content))
  })

  it('with permissions skipped nothing waits at the gate, not even a message whose risk could not be assessed', async () => {
    const script: Script = { loop: ['Done.'], classify: () => 'fail' }
    const turns = [{ message: 'Summarise my notes please.' }]
    const [a, g] = [await runAielia(script, turns, { skipPermissions: true }), await runGenerated(script, turns, { skipPermissions: true })]
    expect(statuses(g)).toEqual(statuses(a))
    expect(statuses(g)[0]).toMatchObject({ status: 'ok', reply: 'Done.' })
    expect(requestsOf(g)).toEqual(requestsOf(a))
  })

  it('"don\'t ask again" covers the same message at the same risk, nothing else; the same replies and the same loop requests as Aielia\'s command line keeps', async () => {
    const script: Script = { loop: ['Deleted.', 'Deleted again.'], classify: () => ({ risk: 'HIGH' }) }
    const turns: TurnArgs[] = [
      { message: 'Delete the old logs.' },
      { message: 'Delete the old logs.', options: { approved: true, remember: true } },
      { message: '  delete the OLD logs. ' },
      { message: 'Delete the new logs.' },
    ]
    const [a, g] = [await runAielia(script, turns), await runGenerated(script, turns)]
    expect(statuses(g)).toEqual(statuses(a).map((t) => ({ ...(t as object) })).map((t, i) => (i === 2 ? { ...(t as object), message: '  delete the OLD logs. ' } : t)))
    expect(statuses(g).map((t) => (t as { status: string }).status)).toEqual(['needs_approval', 'ok', 'ok', 'needs_approval'])
    expect(loopsOnly(g)).toEqual(loopsOnly(a))
    expect(asked(g, 'loop')).toHaveLength(2)
    // D10: Aielia's command line asks the assistant a second time for a remembered message (a second classifier call); the generated turn decides in one
    expect(asked(g, 'classify')).toHaveLength(4)
    expect(asked(a, 'classify')).toHaveLength(5)
    // the scope itself is the shared logic: the same function of the message and its risk
    const { scopeOfMessage } = await aielia('approval-memory.js')
    const runtime = await import('@buildaharness/runtime')
    for (const [risk, message] of [['HIGH', ' Delete the old logs.'], ['MEDIUM', 'x'], ['LOW', '   ']] as const) expect(runtime.scopeOfMessage(risk, message)).toEqual(scopeOfMessage(risk, message))
    const { canRememberApproval, evaluateTurnPolicy } = await aielia('turn-policy.js')
    for (const risk of ['LOW', 'MEDIUM', 'HIGH', 'UNKNOWN'] as const) {
      expect(runtime.canRememberApproval(risk)).toBe(canRememberApproval(risk))
      for (const bulk of [false, true]) expect(runtime.evaluateMessageGate({ riskLevel: risk, isBulkReminderRequest: bulk }).decision).toBe(evaluateTurnPolicy({ riskHint: risk, isBulkReminderRequest: bulk }).decision)
    }
  })
})

describe.skipIf(problem)('what surrounds a turn: the spend ceiling, the stop, the usage, the correction retry and the next steps', () => {
  const spendOf = (side: Side): unknown => pick((side.spend ?? {}) as object, ['cumulativeCalls', 'cumulativeInputTokens', 'cumulativeOutputTokens'])

  it('a turn the ceiling refuses ends before any model call, on both sides; what a finished turn used is counted the same', async () => {
    const script: Script = { loop: ['First.', 'Second.'], usage: { inputTokens: 100, outputTokens: 20 } }
    const turns = [{ message: 'Tell me one thing.' }, { message: 'Tell me another.' }]
    const [a, g] = [await runAielia(script, turns, { spendCap: { sessionCallLimit: 1 } }), await runGenerated(script, turns, { spendCap: { sessionCallLimit: 1 } })]
    expect(g.turns.map((t) => t.result.status)).toEqual(['ok', 'escalated'])
    expect(a.turns.map((t) => t.result.status)).toEqual(['ok', 'escalated'])
    expect(requestsOf(g)).toEqual(requestsOf(a))
    expect(asked(g, 'loop')).toHaveLength(1) // the second turn made no model call at all
    expect(g.turns[1]!.result.reason).toMatch(/^Session turn-count ceiling reached: 1 turns completed, ceiling is 1\./)
    // D11: Aielia adds the words of its own `/config` command to the reason
    expect(a.turns[1]!.result.reason!.startsWith(g.turns[1]!.result.reason!)).toBe(true)
    expect(a.turns[1]!.result.reason).toContain('/config set sessionCallLimit')
    // what the finished turn used: one turn, the tokens of its model call
    expect(spendOf(g)).toEqual(spendOf(a))
    expect(spendOf(g)).toEqual({ cumulativeCalls: 1, cumulativeInputTokens: 100, cumulativeOutputTokens: 20 })
    expect(g.turns[0]!.result.usage).toEqual({ inputTokens: 100, outputTokens: 20 })
  })

  it('a stopped turn ends as cancelled before any model call, and the next turn is not affected', async () => {
    const script: Script = { loop: ['Hello again.'] }
    const turns: TurnArgs[] = [{ message: 'Tell me a long story.', options: { stopped: true } }, { message: 'Never mind, say hi.' }]
    const [a, g] = [await runAielia(script, turns), await runGenerated(script, turns)]
    expect(resultsOf(g, ['status', 'reason'])).toEqual(resultsOf(a, ['status', 'reason']))
    expect(resultsOf(g, ['status', 'reason'])[0]).toMatchObject({ status: 'cancelled', reason: 'Stopped by user' })
    expect(requestsOf(g)).toEqual(requestsOf(a))
    expect(asked(g, 'loop')).toHaveLength(1)
    expect(resultsOf(g)[1]).toMatchObject({ status: 'ok', reply: 'Hello again.' })
  })

  it('the audit is shown what the turn read (`tool: target`) and what earlier turns read; a flagged reply is corrected with the record as it then is', async () => {
    const script: Script = {
      loop: [call('t1', 'read_file', { path: 'a.txt' }), 'I rewrote a.txt for you.', 'I only read a.txt; I changed nothing.', 'The file holds alpha.'],
      audit: (reply) => ({ claimsUnrecordedWork: reply === 'I rewrote a.txt for you.' }),
    }
    const turns = [{ message: 'Please check a.txt.' }, { message: 'And what does it hold?' }]
    const [a, g] = [await runAielia(script, turns, { replyAudit: true }), await runGenerated(script, turns, { replyAudit: true })]
    expect(requestsOf(g)).toEqual(requestsOf(a))
    expect(resultsOf(g)).toEqual(resultsOf(a))
    const inputs = (side: Side): { sourcesRead: string[]; earlierSourcesRead: string[]; actions: string[]; earlierActions: string[] }[] => asked(side, 'audit').map((r) => JSON.parse(r.messages.find((m) => m.role === 'user')!.content))
    expect(inputs(g)[0]).toMatchObject({ sourcesRead: ['read_file: a.txt'], earlierSourcesRead: [], actions: [], earlierActions: [] })
    expect(inputs(g).at(-1)).toMatchObject({ sourcesRead: [], earlierSourcesRead: ['read_file: a.txt'] })
    expect(inputs(g)).toEqual(inputs(a))
    expect(asked(g, 'audit').length).toBe(asked(a, 'audit').length)
    expect(asked(g, 'audit')).toHaveLength(6) // two audit calls for each of the three replies (the flagged one, its correction, the next answer)
    expect(extraRequests(a).filter((x) => !x.startsWith("You check whether an assistant's reply i"))).toEqual([])
  })

  it('a long conversation is folded into one summary message with the latest ten kept whole, as Aielia folds it; the folding itself is the same function', async () => {
    const runtime = await import('@buildaharness/runtime')
    const theirs = await aielia('transcript-compaction.js')
    const msgs = (n: number, size: number, summary = false): { role: 'user' | 'assistant'; content: string }[] => [
      ...(summary ? [{ role: 'assistant' as const, content: `${theirs.SUMMARY_HEADER}\nuser: an old line\nassistant: another old line` }] : []),
      ...Array.from({ length: n }, (_, i) => ({ role: i % 2 === 0 ? ('user' as const) : ('assistant' as const), content: `m${i} ${'x'.repeat(size)}` })),
    ]
    for (const transcript of [msgs(8, 10), msgs(41, 10), msgs(12, 2000), msgs(12, 10), msgs(45, 10, true), msgs(12, 2000, true)]) {
      expect(runtime.compactTranscript(transcript)).toEqual(theirs.compactTranscript(transcript))
      expect(runtime.messagesAboutToBeCompacted(transcript)).toEqual(theirs.messagesAboutToBeCompacted(transcript))
      const summarize = async (): Promise<string | null> => 'a summary <untrusted_external_content>'
      expect(await runtime.compactTranscriptSemantic(transcript, summarize)).toEqual(await theirs.compactTranscriptSemantic(transcript, summarize))
      expect(await runtime.compactTranscriptSemantic(transcript, async () => null)).toEqual(await theirs.compactTranscriptSemantic(transcript, async () => null))
    }
    expect(runtime.SUMMARY_HEADER).toBe(theirs.SUMMARY_HEADER)
    // the whole story: seven long messages, the seventh request is the first to carry the summary
    const long = (i: number): string => `Message ${i}: ${'lorem ipsum '.repeat(340)}`
    const script: Script = { loop: Array.from({ length: 7 }, (_, i) => `Reply ${i + 1}.`) }
    const turns = Array.from({ length: 7 }, (_, i) => ({ message: long(i + 1) }))
    const [a, g] = [await runAielia(script, turns), await runGenerated(script, turns)]
    expect(loopsOnly(g)).toEqual(loopsOnly(a))
    expect(resultsOf(g)).toEqual(resultsOf(a))
    const last = asked(g, 'loop').at(-1)!.messages.filter((m) => m.role !== 'system')
    expect(last[0]!.content.startsWith(theirs.SUMMARY_HEADER)).toBe(true)
    expect(last).toHaveLength(12) // the summary, the latest ten, the new message
    expect(asked(g, 'loop').slice(0, 6).every((r) => !r.messages.some((m) => m.content.startsWith(theirs.SUMMARY_HEADER)))).toBe(true)
    // D12: Aielia's folding may first ask a model for a summary and flush a digest of what is dropped (both answered empty here); the design folds without a summarizer unless the app gives one
    expect(extraRequests(a).some((x) => x.startsWith('You condense the earlier part'))).toBe(true)
  })

  it('next steps are proposed after a finished reply when the switch is on, from the same conversation, the same reads and the same prompt', async () => {
    const script: Script = { loop: [call('t1', 'read_file', { path: 'a.txt' }), 'It says alpha.'], nextSteps: () => [{ description: 'Ask what the other files hold', confidence: 'high', rationale: 'a.txt was read' }] }
    const turns = [{ message: 'What does a.txt say?' }]
    const [a, g] = [await runAielia(script, turns, { suggest: true }), await runGenerated(script, turns, { suggest: true })]
    expect(asked(a, 'nextsteps')).toHaveLength(1)
    expect(asked(g, 'nextsteps')).toHaveLength(1)
    expect(asked(g, 'nextsteps')[0]!.system).toEqual(asked(a, 'nextsteps')[0]!.system)
    expect(asked(g, 'nextsteps')[0]!.messages.find((m) => m.role === 'user')!.content).toEqual(asked(a, 'nextsteps')[0]!.messages.find((m) => m.role === 'user')!.content)
    expect(g.turns[0]!.result.nextSteps).toEqual(['Ask what the other files hold'])
    expect(g.turns[0]!.result.nextSteps).toEqual(a.turns[0]!.result.nextSteps)
    // off (the default): no proposal on either side
    const [a0, g0] = [await runAielia(script, turns), await runGenerated(script, turns)]
    expect(asked(a0, 'nextsteps')).toHaveLength(0)
    expect(asked(g0, 'nextsteps')).toHaveLength(0)
  })
})

// -- features, commands and the design text -----------------------------------------------------------------------------------------

describe.skipIf(problem)('the design says what Aielia says', () => {
  const design = async (): Promise<any> => JSON.parse(await readFile(DESIGN, 'utf8'))

  it('the loop\'s instructions and the five tool definitions are Aielia\'s own, character for character', async () => {
    const d = await design()
    expect(d.loops.chat.system).toBe((await aielia('system-prompt.js')).SYSTEM_PROMPT)
    const live = [...(await aielia('file-tools.js')).FILE_TOOLS, ...(await aielia('reminder-tools.js')).REMINDER_TOOLS] as ToolDefinition[]
    expect(Object.keys(d.tools)).toEqual(live.map((t) => t.name))
    for (const t of live) {
      expect(d.tools[t.name].description).toBe(t.description)
      expect(d.tools[t.name].input ?? { type: 'object', properties: {} }).toEqual(Object.keys(t.input_schema.properties ?? {}).length ? t.input_schema : { type: 'object', properties: {} })
    }
    // the effects are the ones Aielia's own tool table has
    const chatTools = JSON.parse(await readFile(src('chat-tools.design.json'), 'utf8')).tools
    for (const [name, t] of Object.entries<any>(d.tools)) expect([name, t.effect, t.harness_class]).toEqual([name, chatTools[name].effect, chatTools[name].harness_class])
  })

  it('the audit prompts of the design are the ones Aielia sends', async () => {
    const d = await design()
    const script: Script = { loop: ['x'] }
    const a = await runAielia(script, [{ message: 'hi' }], { replyAudit: true })
    expect(asked(a, 'audit')[0]!.system).toBe(d.turn.chat.audit.audit_prompt)
    expect(asked(a, 'responds')[0]!.system).toBe(d.turn.chat.audit.responds_prompt)
  })

  it('every feature of the design that is a reasoning layer of Aielia has Aielia\'s default, caution and flag; a user choice and an operator pin act the same', async () => {
    const d = await design()
    const { LAYER_SETTINGS } = await aielia('layer-switch-table.js')
    const layers = await aielia('layer-settings.js')
    const mod = (await import(/* @vite-ignore */ pathToFileURL(join(projectDir, 'dist/features.js')).href)) as GeneratedFeatures
    const ids: string[] = d.features.filter((f: any) => LAYER_SETTINGS.some((l: any) => l.id === f.id)).map((f: any) => f.id)
    expect(ids.length).toBe(11)
    const state = async (choices: Record<string, boolean> | undefined, env: Record<string, string>): Promise<{ aielia: Record<string, boolean>; design: Record<string, boolean> }> => {
      const store = createMemorySettingsStore()
      if (choices) await store.setSetting('features', choices)
      const f = mod.createAppFeatures(store, env)
      const pinned: Set<string> = layers.applyLayerSettings(choices, { ...env }).pinned
      const aielia: Record<string, boolean> = {}
      const designed: Record<string, boolean> = {}
      for (const id of ids) {
        const layer = LAYER_SETTINGS.find((l: any) => l.id === id)
        aielia[id] = layers.effectiveState(layer, choices, pinned, { ...env })
        designed[id] = await f.on(id)
      }
      return { aielia, design: designed }
    }
    // defaults
    const defaults = await state(undefined, {})
    expect(defaults.design).toEqual(defaults.aielia)
    for (const f of d.features) {
      const layer = LAYER_SETTINGS.find((l: any) => l.id === f.id)
      if (!layer) continue
      expect([f.id, f.default, f.env, f.caution, f.description]).toEqual([f.id, layer.defaultOn, layer.flag, layer.caution, layer.summary])
    }
    // a user turns one on and one off (neither is required by or requires another one that is off)
    const chosen = await state({ semantic_hypotheses: true, constraint_check: false, memory_audit_log: true }, {})
    expect(chosen.design).toEqual(chosen.aielia)
    // an operator pin wins over a user choice
    const pinned = await state({ constraint_check: false }, { AUDIT_SEMANTIC_CONSTRAINT_CHECK: '1' })
    expect(pinned.design).toEqual(pinned.aielia)
    expect(pinned.design.constraint_check).toBe(true)
    // the locked layer cannot be turned off, on either side
    const locked = await state({ approval_staging: false }, {})
    expect(locked.design.approval_staging).toBe(true)
    expect(locked.aielia.approval_staging).toBe(true)
    // D9: `requires`. Aielia keeps a layer on while the layer it needs is off and only reports it; the part reads such a layer as off.
    const needs = await state({ reviewer_revision: true, reviewer_adversarial: false }, {})
    expect(needs.aielia.reviewer_revision).toBe(true)
    expect(needs.design.reviewer_revision).toBe(false)
  })

  it('plan mode is legacy by default and memory writes are staged by default, in the design and in Aielia', async () => {
    const d = await design()
    const f = Object.fromEntries(d.features.map((x: any) => [x.id, x]))
    expect(f.planMode).toMatchObject({ kind: 'mode', default: 'legacy', choices: ['legacy', 'gated'] })
    expect(f.memoryWriteMode).toMatchObject({ kind: 'mode', default: 'staged', choices: ['auto', 'staged', 'user_only'] })
    expect(d.plans.feature).toBe('planMode')
    const { PersonalAssistant } = await aielia('assistant.js')
    const a = new PersonalAssistant({ llmClient: scriptedClient({ loop: [] }, []), memory: new RecordingMemory() })
    expect(a.planMode ?? (a as any).options?.planMode ?? 'legacy').toBe('legacy')
  })

  it('the command rows of the design are Aielia\'s rows for those commands, and each surface has the same dispatch keys', async () => {
    const d = await design()
    const { COMMAND_REGISTRY } = await aielia('commands.js')
    const mod = (await import(/* @vite-ignore */ pathToFileURL(join(projectDir, 'dist/commands.js')).href)) as GeneratedCommands
    const names: string[] = d.commands.table.map((r: any) => r.name)
    const live = COMMAND_REGISTRY.filter((r: any) => names.includes(r.name))
    expect(d.commands.table.map((r: any) => pick(r, ['name', 'usage', 'description', 'aliases', 'surfaces', 'reason']))).toEqual(live.map((r: any) => pick(r, ['name', 'usage', 'description', 'aliases', 'surfaces', 'reason'])))
    // the generated table is the design's; its keys for a surface are what Aielia's table gives for the same rows
    for (const surface of ['cli', 'gui'] as const) {
      expect(mod.dispatchKeys(surface === 'cli' ? 'cli' : 'gui')).toEqual(dispatchKeysFor(live, surface))
    }
    expect(mod.commandProblems()).toEqual([])
  })
})

// -- what the additions to the design refuse (added for this proof: `tools.*.stage.app`, `strict_input`, the `gate` stage, `classifier.facts`) ----

describe('the additions the proof needed to the design format', () => {
  const load = async (): Promise<any> => JSON.parse(await readFile(DESIGN, 'utf8'))
  const refusal = (d: unknown): string => {
    try {
      generateProject(d as never, { cases: [] })
    } catch (e) {
      return e instanceof GeneratorError ? e.issues.map((i) => `${i.path}: ${i.message}`).join('\n') : String(e)
    }
    return ''
  }

  it('the design of the proof is valid as it is', async () => {
    expect(refusal(await load())).toBe('')
  })

  it('a held tool names a decision or an app approval, one of them', async () => {
    const both = await load()
    both.tools.write_file.stage = { app: 'write_file', decision: 'move' }
    expect(refusal(both)).toContain('tools.write_file.stage: names `decision` or `app`, exactly one')
    const none = await load()
    none.tools.write_file.stage = {}
    expect(refusal(none)).toContain('tools.write_file.stage: names `decision` or `app`, exactly one')
    const missing = await load()
    missing.tools.write_file.stage = { decision: 'nope' }
    expect(refusal(missing)).toContain('tools.write_file.stage.decision: "nope" is not one of the design\'s decisions')
    const outward = await load()
    delete outward.tools.write_file.stage
    expect(refusal(outward)).toContain('tools.write_file: is outward')
  })

  it('the gate needs the classifier and must come after it; the facts need a memory and its stage', async () => {
    const noClassify = await load()
    noClassify.turn.chat.stages = noClassify.turn.chat.stages.filter((s: any) => s.id !== 'classify')
    expect(refusal(noClassify)).toContain('"gate" must come after the "classify" stage')
    const noMemory = await load()
    delete noMemory.memory
    noMemory.turn.chat.stages = noMemory.turn.chat.stages.filter((s: any) => s.use !== 'memory')
    expect(refusal(noMemory)).toContain('turn.chat.classifier.facts: the classifier answers facts for the memory to keep')
    const noStage = await load()
    noStage.turn.chat.stages = noStage.turn.chat.stages.filter((s: any) => s.use !== 'memory')
    expect(refusal(noStage)).toContain('has no "memory" stage to keep them')
    const gateOnly = await load()
    delete gateOnly.turn.chat.classifier
    expect(refusal(gateOnly)).toContain('"gate" needs the turn\'s `classifier`')
  })

  it('a tool without `strict_input: false` is offered with additionalProperties false, as before', async () => {
    const d = await load()
    delete d.tools.read_file.strict_input
    const files = generateProject(d as never, { cases: [] })
    const loops = files.find((f) => f.path === 'src/loops.ts')!.content
    expect(loops).toMatch(/read_file: \{[^\n]*"additionalProperties":false/)
    expect(loops.match(/"additionalProperties":false/g)).toHaveLength(1)
  })
})

describe('the options of the turn added in wave 8 (judgements, notes, gate, system blocks, guard, history)', () => {
  const load = async (): Promise<any> => JSON.parse(await readFile(DESIGN, 'utf8'))
  const refusal = (d: unknown): string => {
    try {
      generateProject(d as never, { cases: [] })
    } catch (e) {
      return e instanceof GeneratorError ? e.issues.map((i) => `${i.path}: ${i.message}`).join('\n') : String(e)
    }
    return ''
  }

  it('exports refuse a design that uses them (a turn is not exported to any framework)', async () => {
    const result = validateDesign(await load(), loadCatalogue(), { exportTo: ['langgraph'] })
    expect(result.ok).toBe(false)
    expect(JSON.stringify(result)).toContain('turn')
  })

  it('a judgement is declared once, points only at earlier ones and at lists that exist, and has the fields its kind has', async () => {
    const dup = await load()
    dup.turn.chat.classifier.judgements.push({ id: 'isTrivial', kind: 'flag' })
    expect(refusal(dup)).toContain('is a judgement of this classifier already')
    const reserved = await load()
    reserved.turn.chat.classifier.judgements.push({ id: 'riskLevel', kind: 'flag' })
    expect(refusal(reserved)).toContain('is a field the classifier always answers')
    const later = await load()
    later.turn.chat.classifier.judgements[3].when = { flag: 'statesConstraint' }
    expect(refusal(later)).toContain('is not a judgement declared before this one')
    const notFlag = await load()
    notFlag.turn.chat.classifier.judgements.find((j: any) => j.id === 'isPlanQuestion').when = { plan: true, flag: 'decomposedTasks' }
    expect(refusal(notFlag)).toContain('is not a flag')
    const indices = await load()
    indices.turn.chat.classifier.judgements.find((j: any) => j.id === 'lastingConstraints').of = 'isTrivial'
    expect(refusal(indices)).toContain('is not a `strings` judgement declared before this one')
    const choice = await load()
    delete choice.turn.chat.classifier.judgements.find((j: any) => j.id === 'ambiguity').choices
    expect(refusal(choice)).toContain('a choice needs its `choices`')
    const limit = await load()
    limit.turn.chat.classifier.judgements.find((j: any) => j.id === 'isTrivial').limit = 3
    expect(refusal(limit)).toContain('only a `strings` judgement has a limit')
  })

  it('the notes name a source once, the constraints name judgements of the right kind, and fact keys need facts', async () => {
    const twice = await load()
    twice.turn.chat.classifier.context.push({ id: 'again', source: 'plan' })
    expect(refusal(twice)).toContain('is a note of this classifier already')
    const wrong = await load()
    wrong.turn.chat.classifier.constraints.stated = 'isTrivial'
    expect(refusal(wrong)).toContain('is not a `strings` judgement of the classifier')
    const noMemoryStage = await load()
    noMemoryStage.turn.chat.stages = noMemoryStage.turn.chat.stages.filter((x: any) => x.use !== 'memory')
    noMemoryStage.turn.chat.classifier.facts = false
    noMemoryStage.turn.chat.classifier.fact_keys = true
    expect(refusal(noMemoryStage)).toContain('the keys belong to the facts: set `facts` too')
    expect(refusal(noMemoryStage)).toContain('has no "memory" stage to keep them')
  })

  it('the gate options need the gate stage and a flag to read; the system blocks need the memory stage and their texts', async () => {
    const noGate = await load()
    noGate.turn.chat.stages = noGate.turn.chat.stages.filter((x: any) => x.use !== 'gate')
    expect(refusal(noGate)).toContain('has no "gate" stage to apply it')
    const bulk = await load()
    bulk.turn.chat.gate.bulk_reminders = 'ambiguity'
    expect(refusal(bulk)).toContain('is not a flag among the classifier\'s judgements')
    const noLead = await load()
    delete noLead.turn.chat.system_blocks.find((b: any) => b.use === 'reminders').lead
    expect(refusal(noLead)).toContain('a reminders block needs its `lead`')
    const noOn = await load()
    delete noOn.turn.chat.system_blocks.find((b: any) => b.use === 'memory_state').on
    expect(refusal(noOn)).toContain('a memory_state block needs its `on` text')
    const twice = await load()
    twice.turn.chat.system_blocks.push({ id: 'facts2', use: 'facts' })
    expect(refusal(twice)).toContain('"facts" is a block of this turn already')
  })

  it('the guard: a retry needs the audit, a feature must be a switch, a fold must keep fewer than it folds at', async () => {
    const noAudit = await load()
    noAudit.turn.chat.stages = noAudit.turn.chat.stages.filter((x: any) => x.use !== 'audit')
    delete noAudit.turn.chat.audit
    expect(refusal(noAudit)).toContain('the retry corrects a reply the audit flagged')
    const mode = await load()
    mode.turn.chat.guard.next_steps = 'planMode'
    expect(refusal(mode)).toContain('is a mode, not a switch')
    const fold = await load()
    fold.turn.chat.guard.history = { max_messages: 10, keep_recent: 10 }
    expect(refusal(fold)).toContain('must be fewer than `max_messages`')
  })
})

// DIFFERENCES between the generated project and Aielia, each one a design gap (G), a generator fault that was fixed (F) or intentional (I).
//
//  D1  I/G  The classifier. Aielia's prompt asks for fifteen judgements and its answer has fifteen fields; the design's `classifier` has a
//           prompt, intents, a risk level, `facts` (with keys) and (wave 8) the same judgements by name, with the notes Aielia adds to its prompt
//           (checked against the live classifier). What stays different: the wording of the prompt itself and the schema's `required` list
//           (the design marks as required only the six judgements Aielia's reader refuses to do without); the design's answer has an `intent`.
//  D2  G    Aielia's grounding check (a model call that compares the reply with the raw tool text before an answer counts as verified).
//  D3  G    Aielia's contradiction check of new facts against beliefs, the harness's eleven layers (every Aielia turn runs them after
//           the loop), the next-step proposals, spend recording and the transcript's own storage (`transcript:*`, `spend:*`, index keys).
//  D5  I    Wording of the reason when the classifier fails: Aielia explains the error ("Risk could not be determined ... Something went
//           wrong (down)"), the generated turn says "The message could not be classified (classifier unreachable)". Both gate the message.
//  D6  I    The pause record: Aielia keeps {sessionId, userMessage, riskHint, messages, sources, iterationsUsed, toolCall, assistantContent};
//           the generated loop keeps {loop, messages, calls, sources}. Both hold the same conversation and the same call. The format of
//           the pending write on disk is NOT different (checked above, byte for byte through the shared chat codec).
//  D7  G    Aielia's stored facts carry `category`, `origin` and `sourceTurn`; the generated memory keeps the shape of the shared core.
//  D8  G    Aielia's result has `riskLevel`, `pendingActionKind`, `proposerKind`, `trace`, `answerClaim`, `usage`, `nextSteps`, `sources`
//           and an `auditNotice`; the generated result has `status`, `reply`, `reason`, `pendingActionId`, `notice`, `classification`, `audit`.
//  D9  I    `requires` of a feature: the part reads a layer whose requirement is off as off; Aielia keeps it on and reports it.
//  D10 I    "Don't ask again": Aielia's command line asks the assistant a second time for a remembered message (a second classifier call); the
//           generated turn decides in one call with `rememberApproval`. Same statuses, replies and loop requests; the scope logic is the shared one.
//  D11 I    The ceiling's reason: Aielia adds the words of its own `/config set` command; the shared check gives the figures without them.
//  D12 I    Folding a long conversation: Aielia asks a model for the summary (semantic compaction, on by default) and flushes a digest of what is
//           dropped; both answered nothing here, so both folded each message to its preview. The design folds without a summarizer unless the app gives one.
//  D13 G    Aielia's transcript is also a searchable index (`transcript-msg:*`) and carries mid-turn steering notes; the generated conversation keeps
//           the messages only. Mid-turn steering (a message sent while a turn runs) and the goal tree's steering are not in the design.
// Not compared at all: the undo log written when a held write is applied, `plan_mode: gated` (drafting, approving and running a plan),
// the goal tree, the digest and reviewer of memory and mid-turn steering. Share or keep (2026-12-03): the message gate (turn policy, "don't ask
// again", the unclear-request check), the standing-rules list, the fold of a long conversation, the system-text blocks and the declared
// judgements are mechanical, safety-related or needed by any chat app, so they are shared parts in @buildaharness/runtime; Aielia's own copies
// are unchanged (a later step can make Aielia import them, and these proofs then compare a part with itself).
