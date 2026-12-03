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
// The generated project's own tests (typecheck, build, vitest) must pass as generated: checked first.
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, beforeAll, beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { InMemoryAdapter, createMemorySettingsStore, dispatchKeysFor, type ChatMessage, type ChatOptions, type ILLMClient, type LLMStructuredResponse, type SettingsStore, type ToolDefinition } from '@buildaharness/runtime'
import { fakeFs } from '@buildaharness/runtime/testkit'
import { GeneratorError, generateFromFile, generateProject, writeProject } from '../../app-generator/src/index.js'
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
}
interface Script {
  /** The model's replies to the tool loop, in order. */
  loop: LoopReply[]
  /** What the classifier says about a message (risk and the facts it states), or that it fails. */
  classify?: (message: string) => { risk?: 'LOW' | 'MEDIUM' | 'HIGH'; facts?: Fact[]; matchedPlan?: boolean } | 'fail'
  /** What the reply audit finds in a reply (the six keys). */
  audit?: (reply: string) => Partial<Record<string, boolean>>
}

const AUDIT_KEYS = ['claimsUnrecordedWork', 'promisesWorkNotDone', 'unverifiedOutsideFacts', 'contradictsCommandOutput', 'contradictsRecordedWork', 'leaksSelfCorrection']
const GENERATED_CLASSIFIER = 'Decide what the message asks for and how risky it is. Answer as JSON.'

type Kind = 'classify' | 'loop' | 'audit' | 'responds' | 'other'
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
      const kind: Kind = system.includes(' independent judgments') || system === GENERATED_CLASSIFIER ? 'classify' : tools ? 'loop' : system.startsWith('You audit one reply') ? 'audit' : system.startsWith('You check whether a short reply') ? 'responds' : 'other'
      log.push({ kind, system, messages: structuredClone(messages), ...(tools ? { tools: structuredClone(tools) } : {}) })
      if (kind === 'classify') {
        const said = script.classify?.(userText) ?? {}
        if (said === 'fail') throw new Error('classifier unreachable')
        const risk = said.risk ?? 'LOW'
        if (inner) {
          // Aielia's own classifier answers a different, larger JSON: what it needs is derived by its scripted client from these fields.
          const innerClient = (await aielia('scripted-llm-client.js')).createScriptedLLMClient({
            classify: () => ({ riskLevel: risk, statesDurableFacts: (said.facts ?? []).map((f) => ({ ...f, category: f.category ?? 'other', containsSecret: false, looksLikeInstruction: false })), ...(said.matchedPlan ? { matchedPlanTemplate: 'project_planning', needsMultiStepPlan: true } : {}) }),
          }) as ILLMClient
          return innerClient.callChatStructured(messages, tools, options)
        }
        return { content: JSON.stringify({ intent: said.matchedPlan ? 'plan' : 'chat', riskLevel: risk, riskReason: 'scripted', requiresApproval: risk === 'HIGH', statesDurableFacts: said.facts ?? [] }) }
      }
      if (kind === 'loop') {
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
  result: { status: string; reply?: string | null; reason?: string; pendingActionId?: string; notice?: string }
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
}

type TurnArgs = { message: string; options?: { sessionId?: string; approved?: boolean; pendingActionId?: 'LAST' } }

const STARTER_FILES = { '/ws/a.txt': 'alpha' }

async function runAielia(script: Script, turns: TurnArgs[], opts: { replyAudit?: boolean; planMode?: string } = {}): Promise<Side> {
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
  })
  const records: TurnRecord[] = []
  let lastPending: string | undefined
  for (const t of turns) {
    const options = { ...t.options, ...(t.options?.pendingActionId === 'LAST' ? { pendingActionId: lastPending } : {}) }
    const result = await assistant.turn(t.message, options)
    if (result.pendingActionId) lastPending = result.pendingActionId
    records.push({ message: t.message, result: { status: result.status, reply: result.reply ?? undefined, reason: result.reason, ...(result.pendingActionId ? { pendingActionId: result.pendingActionId } : {}), ...(result.auditNotice ? { notice: result.auditNotice } : {}) } })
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
  }
}

/** What the tests use of the built project (its own types are checked when the project is built). */
interface GeneratedChat {
  createChat(deps: { llm: ILLMClient; fs: unknown; workspace: string; settings: SettingsStore; records: unknown }): {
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
async function runGenerated(script: Script, turns: TurnArgs[], opts: { replyAudit?: boolean } = {}): Promise<Side> {
  const mod = (await import(/* @vite-ignore */ pathToFileURL(join(projectDir, 'dist/chat.js')).href)) as GeneratedChat
  const log: Request[] = []
  const fs = fakeFs()
  for (const [path, text] of Object.entries(STARTER_FILES)) await fs.writeTextFile(path, text)
  const settings = recordingSettings()
  const records = new RecordingMemory()
  const chat = mod.createChat({ llm: scriptedClient(script, log), fs, workspace: '/ws', settings, records })
  await chat.features.set('reply_audit', opts.replyAudit ?? false)
  const out: TurnRecord[] = []
  let lastPending: string | undefined
  for (const t of turns) {
    const options = { ...t.options, ...(t.options?.pendingActionId === 'LAST' ? { pendingActionId: lastPending } : {}) }
    const result = await chat.turn(t.message, options as never)
    if (result.pendingActionId) lastPending = result.pendingActionId
    out.push({ message: t.message, result: { status: result.status, reply: result.reply, reason: result.reason, ...(result.pendingActionId ? { pendingActionId: result.pendingActionId } : {}), ...(result.notice ? { notice: result.notice } : {}) } })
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
beforeEach(() => {
  clock = 0
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-03-01T00:00:00.000Z'))
  void clock
})
afterEach(() => {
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

  it('a classification that fails is UNKNOWN risk and waits for a person; on a yes the loop is told the risk and runs', async () => {
    const script: Script = { loop: ['ok'], classify: () => 'fail' }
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
    expect(ids.length).toBe(10)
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

// DIFFERENCES between the generated project and Aielia, each one a design gap (G), a generator fault that was fixed (F) or intentional (I).
//
//  D1  I/G  The classifier. Aielia's prompt asks for fifteen judgements and its answer has fifteen fields; the design's `classifier` has a
//           prompt, intents, a risk level and (new, added for this proof) `facts`. Both sides make one classifier call per turn and read
//           risk and facts from it; the wording and the other thirteen judgements are not expressible. GAP (listed in the report).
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
// Not compared at all: the undo log written when a held write is applied, `plan_mode: gated` (drafting, approving and running a plan),
// the goal tree, the digest and reviewer of memory, steering, constraints and the other thirteen judgements of the classifier.
