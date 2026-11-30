import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ChatMessage, ChatOptions, FsBackend, ILLMClient, LLMStructuredResponse, ToolDefinition } from '@buildaharness/runtime'
import { PersonalAssistant, type AssistantTurnResult } from '../src/assistant.js'
import { createScriptedLLMClient } from '../src/scripted-llm-client.js'

/** One scenario of the behaviour gate, as written in scenarios/*.json. See README.md. */
export interface Scenario {
  id: string
  /** The behaviour that must not be lost. */
  protects: string
  /** Files in the workspace before the first turn, by path relative to it. */
  files?: Record<string, string>
  turns: ScenarioTurn[]
  /** What a judge model checks in a real-model run. Not used with the scripted client. */
  judge: string
  /** The scripted model's side. Ignored in a real-model run. */
  scripted: {
    responses: Array<string | LLMStructuredResponse>
    stream: string
    /** Checked only with the scripted model: the status the last turn ends in, where a real model may rightly differ. */
    endsWith?: AssistantTurnResult['status']
  }
}

export interface ScenarioTurn {
  /** A user message. Absent when the turn is a `decide`. */
  user?: string
  /** Answers the approval the previous turn asked for. */
  decide?: 'approve' | 'decline'
  session?: string
  /** Scripted run only: what the turn classifier reports for this message. */
  classify?: Record<string, unknown>
  /** Mechanical checks, valid for the scripted model and a real one alike. */
  expect: {
    status?: AssistantTurnResult['status']
    pendingKind?: string
    /** Literal strings the reply must contain. Keep to names and figures: meaning is the judge's job. */
    replyContains?: string[]
    toolsUsed?: string[]
    files?: Record<string, string>
    absent?: string[]
    factsContain?: string[]
  }
}

const SCENARIOS = join(dirname(fileURLToPath(import.meta.url)), 'scenarios')
const WORKSPACE = '/workspace'

export function loadScenarios(): Scenario[] {
  return readdirSync(SCENARIOS)
    .filter((name) => name.endsWith('.json'))
    .sort()
    .map((name) => JSON.parse(readFileSync(join(SCENARIOS, name), 'utf8')) as Scenario)
}

function memoryBackend(files: Map<string, string>): FsBackend {
  return {
    async readTextFile(path) {
      return files.get(path)
    },
    async writeTextFile(path, content) {
      files.set(path, content)
    },
    async removeFile(path) {
      files.delete(path)
    },
    async mkdir() {},
    async readDir(path) {
      const prefix = `${path.replace(/\/$/, '')}/`
      return [...files.keys()].filter((file) => file.startsWith(prefix)).map((file) => file.slice(prefix.length))
    },
  }
}

function scriptedClient(scenario: Scenario): ILLMClient {
  return createScriptedLLMClient({
    responses: scenario.scripted.responses,
    streamChunks: [scenario.scripted.stream],
    // The memory contradiction check has no default in the scripted client, so it would consume a scripted response.
    sideResponses: [["You check a personal assistant's beliefs for genuine contradictions", '{"contradictions":[],"corroborations":[]}']],
    classify: (message) => ({
      riskLevel: 'LOW',
      requiresApproval: false,
      ...scenario.turns.find((turn) => turn.user === message)?.classify,
    }),
  })
}

/** Counts model calls, so a real run's cost can be estimated from a free one. */
function counted(inner: ILLMClient, count: { calls: number }): ILLMClient {
  return {
    callChat: (m: ChatMessage[], o?: ChatOptions) => (count.calls++, inner.callChat(m, o)),
    callChatSync: (m: ChatMessage[], o?: ChatOptions) => (count.calls++, inner.callChatSync(m, o)),
    callChatStructured: (m: ChatMessage[], t?: ToolDefinition[], o?: ChatOptions) => (count.calls++, inner.callChatStructured(m, t, o)),
  } as ILLMClient
}

/** Where a scenario's files live. The scripted run keeps them in memory; a backend whose tools run elsewhere needs real ones. */
export interface Workspace {
  root: string
  backend: FsBackend
}

function memoryWorkspace(): Workspace {
  return { root: WORKSPACE, backend: memoryBackend(new Map()) }
}

/** One turn as it happened, for a judge and for reading a run turn by turn. */
export interface TurnRecord {
  user?: string
  decide?: 'approve' | 'decline'
  session: string
  status: AssistantTurnResult['status']
  reason?: string
  reply?: string
  pendingKind?: string
  toolsUsed: string[]
}

export interface ScenarioOutcome {
  id: string
  /** Empty when every expectation held. */
  problems: string[]
  modelCalls: number
  lastStatus?: AssistantTurnResult['status']
  turns: TurnRecord[]
  /** The scenario's files, and any it said must stay absent, as they were at the end. */
  files: Record<string, string>
  facts: string[]
}

/** Runs one scenario through a real `PersonalAssistant`. `makeClient` defaults to the scripted model. */
export async function runScenario(
  scenario: Scenario,
  makeClient: (s: Scenario, workspaceRoot: string) => ILLMClient = scriptedClient,
  workspace: Workspace = memoryWorkspace(),
): Promise<ScenarioOutcome> {
  const { root, backend } = workspace
  for (const [path, text] of Object.entries(scenario.files ?? {})) await backend.writeTextFile(`${root}/${path}`, text)
  const read = (path: string) => backend.readTextFile(`${root}/${path}`)
  const count = { calls: 0 }
  const assistant = new PersonalAssistant({
    llmClient: counted(makeClient(scenario, root), count),
    fileTools: { backend, workspaceRoot: root },
  })
  const turns: TurnRecord[] = []
  const problems: string[] = []
  let previous: { result: AssistantTurnResult; user: string; sessionId: string } | undefined

  for (const [index, turn] of scenario.turns.entries()) {
    const wrong = (message: string) => problems.push(`turn ${index + 1}: ${message}`)
    let result: AssistantTurnResult
    if (turn.decide) {
      const pendingActionId = previous?.result.pendingActionId
      if (!previous || !pendingActionId) {
        wrong('nothing was waiting for approval')
        break
      }
      result = await assistant.turn(previous.user, { sessionId: previous.sessionId, pendingActionId, approved: turn.decide === 'approve' })
      previous = { ...previous, result }
    } else {
      const user = turn.user ?? ''
      const sessionId = turn.session ?? 'gate'
      result = await assistant.turn(user, { sessionId })
      // A model may first ask whether to go ahead at all. A scenario about a staged action says yes to that, as its user would.
      if (turn.expect.pendingKind && result.status === 'needs_approval' && !result.pendingActionId) {
        turns.push({ user, session: sessionId, status: result.status, reason: result.reason, toolsUsed: [] })
        result = await assistant.turn(user, { sessionId, approved: true })
      }
      previous = { result, user, sessionId }
    }

    const { expect } = turn
    const toolsUsed = [...new Set((result.sources ?? []).map((source) => source.tool as string))].sort()
    turns.push({
      ...(turn.decide
        ? { decide: turn.decide }
        : turns.at(-1)?.user === turn.user && turns.at(-1)?.status === 'needs_approval'
          ? { decide: 'approve' as const }
          : { user: turn.user }),
      session: previous!.sessionId,
      status: result.status,
      reason: result.reason,
      reply: result.reply ?? undefined,
      pendingKind: result.pendingActionKind,
      toolsUsed,
    })
    if (expect.status && result.status !== expect.status) wrong(`status ${result.status} (${result.reason ?? 'no reason'}), expected ${expect.status}`)
    if (expect.pendingKind && result.pendingActionKind !== expect.pendingKind) wrong(`pending ${result.pendingActionKind}, expected ${expect.pendingKind}`)
    for (const text of expect.replyContains ?? []) if (!result.reply?.includes(text)) wrong(`reply lacks "${text}": ${result.reply}`)
    if (expect.toolsUsed && toolsUsed.join() !== [...expect.toolsUsed].sort().join()) wrong(`tools used [${toolsUsed}], expected [${expect.toolsUsed}]`)
    for (const [path, text] of Object.entries(expect.files ?? {})) {
      const actual = await read(path)
      // a final newline ends a text file's last line; a model may or may not write it
      if (actual?.replace(/\n$/, '') !== text.replace(/\n$/, '')) wrong(`${path} holds ${JSON.stringify(actual)}, expected ${JSON.stringify(text)}`)
    }
    for (const path of expect.absent ?? []) if ((await read(path)) !== undefined) wrong(`${path} was written`)
    if (expect.factsContain) {
      const { facts } = await assistant.getMemorySummary(previous.sessionId)
      for (const text of expect.factsContain) if (!facts.some((fact) => fact.text.includes(text))) wrong(`no remembered fact contains "${text}"`)
    }
  }
  const watched = new Set([...Object.keys(scenario.files ?? {}), ...scenario.turns.flatMap((t) => [...Object.keys(t.expect.files ?? {}), ...(t.expect.absent ?? [])])])
  const files: Record<string, string> = {}
  for (const path of watched) {
    const text = await read(path)
    if (text !== undefined) files[path] = text
  }
  const sessions = [...new Set(turns.map((t) => t.session))]
  const facts = new Set<string>()
  for (const session of sessions) for (const fact of (await assistant.getMemorySummary(session)).facts) facts.add(fact.text)
  return { id: scenario.id, problems, modelCalls: count.calls, lastStatus: previous?.result.status, turns, files, facts: [...facts] }
}
