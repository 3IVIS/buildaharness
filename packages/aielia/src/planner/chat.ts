// The chat side of Aielia Plan (plans/aielia_planner_plan.html, H2): each message is read into the plan's record through the shared
// `capture_turn` part, and the assistant gets the plan as its turn context (the shared context port). The assistant of the Plan chat is the
// usual one with agent plan mode off. Pure: no node:* and no DOM imports.
import { captureContextSource, raceStop, readReferencePages, recordMessage, routeChatMode, UNTRUSTED_CONTENT_PROMPT, wrapUntrusted } from '@buildaharness/runtime'
import type { CapturePort, CaptureTurnStatus, ChatModeId, ChatOutcome, CaptureSteps, CaptureWords, ILLMClient, TokenUsage, TurnContextSource } from '@buildaharness/runtime'
import { buildAssistantOptions, type AssistantPlatform } from '../assistant-options.js'
import type { PersonalAssistantOptions } from '../assistant.js'
import type { AssistantConfig } from '../config.js'
import { TurnAbortedError } from '@buildaharness/runtime'
import { capturePlanEntries } from './capture.js'
import { changePlanByMessage } from './changes.js'
import type { PlanChangeOutcome, PlanChangePort } from './changes.js'
import { renderPlanContext } from './context.js'
import { NAME_TASKS_RULE } from './names.js'
import { draftPlanByMessage } from './drafting.js'
import type { PlanDraftOutcome, PlanDraftPending } from './drafting.js'
import { readPlanIntent } from './intent.js'
import type { PlanIntent, PlanIntentReading } from './intent.js'
import type { Workplan } from './model.js'
import type { PlanRecordChange } from './plan-service.js'
import { PLAN_TOOL_NAMES } from './spend.js'

/** What the host supplies: the stored plans, the open one, the selected task and the day. */
export type PlanChatPort = PlanChangePort & {
  /** The person's "record from chat" permission. Absent: on. */
  captureEnabled?(): boolean | Promise<boolean>
  /** Reads a web page a message points to as material. Absent: the host cannot read pages. */
  readPage?(url: string): Promise<string>
  /** "Just answer": this turn saves nothing in the plan or its record. Set by runPlanChatTurn on the port it hands back. */
  answerOnly?: boolean
}

interface CaptureState {
  record: Workplan['record']
  /** Read from the message and not yet saved. */
  changes: PlanRecordChange[]
}

const WORDS: CaptureWords = {
  needsArticle: '',
  notCaptured:
    '\n\n[The system could not record what the person just said in the plan\'s record. It is not recorded: do not say it was saved or noted. If it matters, suggest they say it again.]',
  // The plan text is already budgeted and marked as data; cutting it here would break that marking.
  maxArticleChars: Number.MAX_SAFE_INTEGER,
  clipNote: '',
  // No title here: everything typed stays inside the marked block.
  articleNote: () =>
    `The person's project plan as it is stored now, with its record of decisions, constraints, assumptions and open questions. Answer from it. ${NAME_TASKS_RULE}This reply cannot change the plan: never say you changed it; when the person reports something that would alter it, or passes on what someone else said, ask whether to change the plan. ${UNTRUSTED_CONTENT_PROMPT}`,
  ideasNote: '',
  styleNote: '',
  sourcesNote: '',
  openNote: '',
  nothingOpen: '',
}

/** Under "Just answer" the reply must not read as if something was done. */
const ANSWER_ONLY_WORDS: CaptureWords = {
  ...WORDS,
  articleNote: () =>
    `The person's project plan as it is stored now, with its record of decisions, constraints, assumptions and open questions. Answer from it. ${NAME_TASKS_RULE}The person chose "Just answer": this message changes and saves nothing in the plan or its record. Never say or imply that anything was changed, added, noted or recorded. If they ask for a change or report something that would alter the plan, say it has not been made and that they can choose "Change the plan" or "Auto" in the box below the message. ${UNTRUSTED_CONTENT_PROMPT}`,
}

/** The shared capture port over the plan service, so what is recorded is one undo step of the plan. A plan takes the place of an article. */
function capturePort(port: PlanChatPort): CapturePort<CaptureState, never, { id: string; title: string }> {
  const planId = port.planId()
  const load = async (): Promise<Workplan> => {
    const plan = await port.service.load(planId)
    if (!plan) throw new Error(`There is no plan ${planId}.`)
    return plan
  }
  return {
    captureEnabled: async () => !port.answerOnly && (port.captureEnabled ? port.captureEnabled() : true),
    articles: async () => [{ id: planId, title: (await load()).title }],
    load: async () => ({ record: (await load()).record, changes: [] }),
    async save(state) {
      const saved = await port.service.addRecordEntries(planId, state.changes, 'record from chat')
      if (!saved.ok) throw new Error(saved.reasons.map((r) => r.reason).join('; '))
    },
    getActive: async () => planId,
    setActive: async () => {},
    getPending: async () => undefined,
    setPending: async () => {},
    async articleText() {
      return renderPlanContext(await load(), { today: port.today(), selectedId: port.selectedId?.(), budgetChars: port.budgetChars }).text
    },
  }
}

const steps = (llmClient: ILLMClient, model?: string, onUsage?: (usage: TokenUsage) => void): CaptureSteps<CaptureState, never, { id: string; title: string }> => ({
  async capture(message, state, [plan]) {
    const changes = await capturePlanEntries({ message, record: state.record }, llmClient, model, onUsage)
    if (!changes) return { status: 'not_captured', state, applied: [] }
    return { status: 'captured', state: changes.length > 0 ? { ...state, changes } : state, articleId: plan?.id, applied: changes.map((c) => c.list) }
  },
  applyHeld: (state) => state,
  // The plan's text holds the record, so there is no separate block for it.
  renderRecord: () => '',
})

/** The plan as the assistant's turn context (`appContext`). A failed capture or save gives the not-recorded note; the turn still answers. */
export function planContextSource(port: PlanChatPort): TurnContextSource {
  return (turn) => {
    const bound = capturePort(port)
    return captureContextSource({ port: bound, words: port.answerOnly ? ANSWER_ONLY_WORDS : WORDS, steps: ({ llmClient, model, onUsage }) => steps(llmClient, model, onUsage) })(turn)
  }
}

/** Only the recording half, for a message that changes the plan instead of getting a reply (every mode records). Never throws. */
export function recordPlanMessage(message: string, port: PlanChatPort, llmClient: ILLMClient, model?: string, onUsage?: (usage: TokenUsage) => void): Promise<{ status: CaptureTurnStatus | 'off' }> {
  return recordMessage({ message, port: capturePort(port) }, steps(llmClient, model, onUsage), WORDS)
}

/**
 * The Plan chat's assistant: the shared options with agent plan mode off (the name clash of section 2) and the plan as context. Whatever
 * the host supplies, the model is offered search and page reading only: no file, shell or mail tool (plan changes are operations, not tools).
 */
export function buildPlanAssistantOptions(config: AssistantConfig, platform: AssistantPlatform, port: PlanChatPort): PersonalAssistantOptions {
  const { fileTools: _files, shellTools: _shell, actionTools: _actions, ...safe } = platform
  return { ...buildAssistantOptions({ ...config, planMode: 'legacy' }, safe), appContext: planContextSource(port), toolAllowList: PLAN_TOOL_NAMES,
    // This chat has no approve button, so a request that would need one is refused.
    webApproval: 'refuse' }
}

const OUTCOME_OF: Record<PlanIntent, ChatOutcome> = { change: 'apply', suggest: 'propose', draft: 'draft', check: 'review', answer: 'answer' }

export type PlanChatTurn =
  /**
   * Nothing was changed here; the host goes on: `answer` runs the usual assistant turn over `port` (which records the message, except
   * under "Just answer"), `check` is the review flow. `links` are the pages the message points to as material.
   */
  | { kind: 'answer'; links: string[]; port: PlanChatPort }
  | { kind: 'check'; links: string[] }
  /** Auto could not read what the message asks for (the call failed or gave nothing usable): nothing was done, and the host says so. */
  | { kind: 'unread'; links: string[]; error?: unknown }
  | ((PlanChangeOutcome | PlanDraftOutcome) & { links: string[] })

/** How much of a page a message points to goes to the model. */
const PAGE_CHARS = 8000

/** The linked pages as material for a change or a draft, marked as outside content; a page that cannot be read is named as such. */
async function linkedPages(links: string[], port: PlanChatPort, signal?: AbortSignal): Promise<string | undefined> {
  if (links.length === 0) return undefined
  const read = await raceStop(readReferencePages(links, { fetchPage: port.readPage?.bind(port), maxChars: PAGE_CHARS, noReader: 'pages cannot be read here', noText: 'the page had no text' }), signal)
  if (read === 'stopped') throw new TurnAbortedError()
  const parts = [
    ...read.pages.map((p) => wrapUntrusted(`Page ${p.url}\n${p.text}`)),
    ...read.failed.map((f) => `Could not read ${wrapUntrusted(`${f.url}: ${f.reason}`)}`),
  ]
  return `${UNTRUSTED_CONTENT_PROMPT}\n${parts.join('\n')}`
}

const NOT_RECORDED = ' What you said could not be recorded in the plan; say it again if it matters.'

/**
 * Where one chat message goes under the chosen mode (6.0, 6.1). Only Auto makes the reading call. A change or a suggestion records the
 * message first, then asks for operations or a draft; no other outcome can change the plan's tasks. With `pendingDraft` (questions a draft
 * asked), the message is the answer to them and is not read for intent; `answer` mode leaves them waiting.
 */
export async function runPlanChatTurn(request: {
  message: string
  mode: ChatModeId
  lastReply?: string
  pendingDraft?: PlanDraftPending
  port: PlanChatPort
  llmClient: ILLMClient
  model?: string
  onUsage?: (usage: TokenUsage) => void
  signal?: AbortSignal
}): Promise<PlanChatTurn> {
  const { message, port, llmClient, model, onUsage, signal, lastReply } = request
  const note = (status: CaptureTurnStatus | 'off', text: string) => (status === 'not_captured' ? text + NOT_RECORDED : text)
  // A stop is honoured at once: the recording call finishes in the background and keeps what was said.
  const record = async () => {
    const recorded = await raceStop(recordPlanMessage(message, port, llmClient, model, onUsage), signal)
    if (recorded === 'stopped') throw new TurnAbortedError()
    return recorded
  }
  const draft = async (links: string[], pending?: PlanDraftPending): Promise<PlanChatTurn> => {
    const recorded = await record()
    const material = await linkedPages(links, port, signal)
    // No task is named: the message says which one. The toolbar's "Break down" calls draftPlanByMessage with the selected task.
    const outcome = await draftPlanByMessage({ message, pending, lastReply, material, port, llmClient, model, onUsage, signal })
    return { ...outcome, text: note(recorded.status, outcome.text), links }
  }
  if (request.pendingDraft?.planId === port.planId() && request.mode !== 'answer') return draft([], request.pendingDraft)
  const route = await routeChatMode<PlanIntentReading>({
    mode: request.mode,
    async read() {
      const plan = await port.service.load(port.planId())
      if (!plan) return undefined
      const selected = port.selectedId?.()
      return readPlanIntent({ message, lastReply, planIsEmpty: plan.tasks.length === 0, selectedTask: plan.tasks.find((t) => t.id === selected)?.title }, llmClient, model, onUsage, signal)
    },
    outcomeOf: (reading) => OUTCOME_OF[reading.intent],
  })
  if (route?.reading?.failed) return { kind: 'unread', links: [], error: route.reading.failed.error }
  const links = route?.reading?.links ?? []
  if (route?.outcome === 'draft') return draft(links)
  if (route?.outcome === 'review') return { kind: 'check', links }
  if (route?.outcome !== 'apply' && route?.outcome !== 'propose') return { kind: 'answer', links, port: request.mode === 'answer' ? { ...port, answerOnly: true } : port }
  const recorded = await record()
  const material = await linkedPages(links, port, signal)
  const outcome = await changePlanByMessage({ message, lastReply, material, suggest: route.outcome === 'propose', port, llmClient, model, onUsage, signal })
  return { ...outcome, text: note(recorded.status, outcome.text), links }
}
