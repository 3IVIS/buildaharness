// The chat side of Aielia Plan (plans/aielia_planner_plan.html, H2): each message is read into the plan's record through the shared
// `capture_turn` part, and the assistant gets the plan as its turn context (the shared context port). The assistant of the Plan chat is the
// usual one with agent plan mode off. Pure: no node:* and no DOM imports.
import { captureContextSource, recordMessage, UNTRUSTED_CONTENT_PROMPT } from '@buildaharness/runtime'
import type { CapturePort, CaptureTurnStatus, CaptureSteps, CaptureWords, ILLMClient, TokenUsage, TurnContextSource } from '@buildaharness/runtime'
import { buildAssistantOptions, type AssistantPlatform } from '../assistant-options.js'
import type { PersonalAssistantOptions } from '../assistant.js'
import type { AssistantConfig } from '../config.js'
import { capturePlanEntries } from './capture.js'
import { renderPlanContext } from './context.js'
import type { Workplan } from './model.js'
import type { PlanRecordChange, PlanStoreService } from './plan-service.js'

/** What the host supplies: the stored plans, the open one, the selected task and the day. */
export interface PlanChatPort {
  service: PlanStoreService
  planId: () => string
  selectedId?: () => string | undefined
  /** A calendar day, for the schedule and the checks. */
  today: () => string
  budgetChars?: number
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
    `The person's project plan as it is stored now, with its record of decisions, constraints, assumptions and open questions. Answer from it. This reply cannot change the plan: never say you changed it; when the person reports something that would alter it, or passes on what someone else said, ask whether to change the plan. ${UNTRUSTED_CONTENT_PROMPT}`,
  ideasNote: '',
  styleNote: '',
  sourcesNote: '',
  openNote: '',
  nothingOpen: '',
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
    return captureContextSource({ port: bound, words: WORDS, steps: ({ llmClient, model, onUsage }) => steps(llmClient, model, onUsage) })(turn)
  }
}

/** Only the recording half, for a message that changes the plan instead of getting a reply (every mode records). Never throws. */
export function recordPlanMessage(message: string, port: PlanChatPort, llmClient: ILLMClient, model?: string, onUsage?: (usage: TokenUsage) => void): Promise<{ status: CaptureTurnStatus | 'off' }> {
  return recordMessage({ message, port: capturePort(port) }, steps(llmClient, model, onUsage), WORDS)
}

/** The Plan chat's assistant: the shared options with agent plan mode off (the name clash of section 2) and the plan as context. */
export function buildPlanAssistantOptions(config: AssistantConfig, platform: AssistantPlatform, port: PlanChatPort): PersonalAssistantOptions {
  return { ...buildAssistantOptions({ ...config, planMode: 'legacy' }, platform), appContext: planContextSource(port) }
}
