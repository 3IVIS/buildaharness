import type { ChatMessage, ILLMClient, TokenUsage } from '../llm-client'
import { askModel } from './ask-model'

/**
 * One drafting revision of a plan: the model sees the running draft and the user's message, with no tools, and answers a JSON
 * object (reply, tasks, success criteria, rationale, ready for approval, optionally a question). The answer is read tolerantly and
 * checked; anything that is not a usable draft gives null, so the caller keeps the draft and says so. One retry with a reminder
 * recovers a reply that was prose or wrapped in markup; a failed call is not retried.
 *
 * The plan's shape is the caller's: the schema and the system prompt are parameters (the defaults here are the ones Aielia uses),
 * and a proposed question is checked by the caller's own validator. The task type is the caller's too (it needs only the fields below).
 */

export type PlanTaskRisk = 'LOW' | 'MEDIUM' | 'HIGH'

/** A task as the draft carries it. */
export interface PlanDraftTask {
  id: string
  description: string
  depends_on: string[]
  riskLevel: PlanTaskRisk
}

/** A question the draft wants answered before it goes on; the caller's own type (its options are read as `{ label }`). */
export interface PlanDraftQuestionBase {
  id: string
  question: string
  options: { label: string }[]
}

export interface PlanDraftTurnOf<Q = PlanDraftQuestionBase> {
  /** A short summary of the current draft (or the answer to a question about it), shown to the user. */
  reply: string
  tasks: PlanDraftTask[]
  successCriteria: string
  rationale: string
  /** True only when the model reads the user as satisfied and ready to proceed. Any missing or wrong-typed value is false. */
  readyForApproval: boolean
  /** Set only when the revision hit an ambiguity worth pausing on; then `readyForApproval` is false. */
  question?: Q
}

/** The current draft as the model is shown it. Tasks may carry no risk yet (shown LOW). */
export interface PlanDraftState {
  tasks: { id: string; description: string; depends_on: string[]; riskLevel?: PlanTaskRisk }[]
  successCriteria: string
  rationale: string | undefined
}

export const PLAN_DRAFT_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    reply: { type: 'string' },
    success_criteria: { type: 'string' },
    rationale: { type: 'string' },
    ready_for_approval: { type: 'boolean' },
    tasks: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          description: { type: 'string' },
          depends_on: { type: 'array', items: { type: 'string' } },
          risk_level: { type: 'string', enum: ['LOW', 'MEDIUM', 'HIGH'] },
        },
        required: ['id', 'description', 'depends_on', 'risk_level'],
      },
    },
    question: {
      type: ['object', 'null'],
      properties: {
        id: { type: 'string' },
        question: { type: 'string' },
        options: {
          type: 'array',
          items: {
            type: 'object',
            properties: { label: { type: 'string' } },
            required: ['label'],
          },
        },
      },
      required: ['id', 'question', 'options'],
    },
  },
  required: ['reply', 'success_criteria', 'rationale', 'tasks'],
}

export const PLAN_DRAFT_SYSTEM_PROMPT =
  'You are drafting a multi-step plan with the user, one revision at a time — you have NO tools ' +
  'available in this mode, only this conversation. Each user message either refines the plan ' +
  "(add/remove/reorder/reword tasks) or asks a question about the current draft. Respond with JSON " +
  'only, no prose: {"reply": string, "success_criteria": string, "rationale": string, ' +
  '"ready_for_approval": boolean, "tasks": ' +
  '[{"id": string, "description": string, "depends_on": string[], "risk_level": "LOW"|"MEDIUM"|"HIGH"}], ' +
  '"question": {"id": string, "question": string, "options": [{"label": string}, ...]} | null}. ' +
  '`reply` is a short, conversational summary of the current draft (or an answer to the user\'s ' +
  'question) to show them directly — do not repeat the raw task list in it. `rationale` explains why ' +
  'this approach, not just what the tasks are. This plan is not executed until the user explicitly ' +
  'approves it later, so it is safe to draft steps that would otherwise be risky. Set ' +
  '`ready_for_approval` to true ONLY when the user has clearly signaled they are satisfied with ' +
  'the draft and want to proceed with it (e.g. "looks good", "let\'s do this", "approve it") — ' +
  'leave it false while still refining, or when the message just asks a question about the draft. ' +
  'Only set `question` (and leave it null otherwise) when you hit a genuine ambiguity worth pausing ' +
  'on instead of guessing — an unclear scope boundary, or a MEDIUM/HIGH-risk branch point with more ' +
  'than one viable approach — never for something you could reasonably decide yourself. `question.options` ' +
  'must have between 2 and 4 entries. When you set `question`, also set `ready_for_approval` to false ' +
  'and echo the current `tasks`/`success_criteria`/`rationale` back unchanged (you are pausing on this ' +
  'revision, not making one).'

export const PLAN_DRAFT_RETRY_REMINDER =
  'Your previous reply was not the required JSON object. Respond again with ONLY the JSON object described ' +
  'above — no prose, no markdown, no tags around it — revising the draft for the same user message.'

/** The running draft as one message, so the model sees exactly what it revised last turn. */
export function describePlanDraft(draft: PlanDraftState): string {
  if (draft.tasks.length === 0) return '(No draft yet — this is the first message.)'
  const lines = draft.tasks.map((t) => `- id: ${t.id}; ${t.description}; depends_on: [${t.depends_on.join(', ')}]; risk: ${t.riskLevel ?? 'LOW'}`)
  return `Current draft:\nSuccess criteria: ${draft.successCriteria}\nRationale: ${draft.rationale}\nTasks:\n${lines.join('\n')}`
}

function isValidTask(value: unknown): value is { id: string; description: string; depends_on: string[]; risk_level: PlanTaskRisk } {
  if (typeof value !== 'object' || value === null) return false
  const v = value as Record<string, unknown>
  return (
    typeof v.id === 'string' &&
    typeof v.description === 'string' &&
    Array.isArray(v.depends_on) &&
    v.depends_on.every((d) => typeof d === 'string') &&
    (v.risk_level === 'LOW' || v.risk_level === 'MEDIUM' || v.risk_level === 'HIGH')
  )
}

function isQuestionShape(value: unknown): value is PlanDraftQuestionBase {
  if (typeof value !== 'object' || value === null) return false
  const v = value as Record<string, unknown>
  return (
    typeof v.id === 'string' &&
    typeof v.question === 'string' &&
    Array.isArray(v.options) &&
    v.options.every((o) => typeof o === 'object' && o !== null && typeof (o as Record<string, unknown>).label === 'string')
  )
}

/**
 * Reads one drafting response; null for anything that is not a usable draft (missing fields, no valid task). Tasks that are not
 * valid are dropped. A question of a wrong shape, or one `checkQuestion` throws on, is dropped and the revision stays an ordinary one.
 */
export function readPlanDraftTurn<Q = PlanDraftQuestionBase>(value: unknown, checkQuestion?: (question: PlanDraftQuestionBase) => void): PlanDraftTurnOf<Q> | null {
  if (typeof value !== 'object' || value === null) return null
  const parsed = value as Record<string, unknown>
  if (typeof parsed.reply !== 'string' || typeof parsed.success_criteria !== 'string' || typeof parsed.rationale !== 'string') return null
  if (!Array.isArray(parsed.tasks)) return null
  const rawTasks = parsed.tasks.filter(isValidTask)
  if (rawTasks.length === 0) return null
  const tasks: PlanDraftTask[] = rawTasks.map((t) => ({ id: t.id, description: t.description, depends_on: t.depends_on, riskLevel: t.risk_level }))
  const readyForApproval = typeof parsed.ready_for_approval === 'boolean' ? parsed.ready_for_approval : false
  const question = readQuestion<Q>(parsed.question, checkQuestion)
  return { reply: parsed.reply, tasks, successCriteria: parsed.success_criteria, rationale: parsed.rationale, readyForApproval: question ? false : readyForApproval, question }
}

function readQuestion<Q>(value: unknown, check?: (question: PlanDraftQuestionBase) => void): Q | undefined {
  if (value === null || value === undefined) return undefined
  if (!isQuestionShape(value)) return undefined
  const question: PlanDraftQuestionBase = { id: value.id, question: value.question, options: value.options.map((o) => ({ label: o.label })) }
  try {
    check?.(question)
  } catch {
    return undefined
  }
  return question as unknown as Q
}

export interface PlanRevisionRequest {
  client: ILLMClient
  userMessage: string
  draft: PlanDraftState
  model?: string
  onUsage?: (usage: TokenUsage) => void
  /** Real state gathered while preparing a from-scratch draft; sent as one extra message after the draft. */
  groundingContext?: string
  /** Defaults: PLAN_DRAFT_SYSTEM_PROMPT, PLAN_DRAFT_SCHEMA, PLAN_DRAFT_RETRY_REMINDER. */
  system?: string
  schema?: Record<string, unknown>
  retryReminder?: string
  /** Throws on a proposed question that is out of range for the app; the question is then dropped. */
  checkQuestion?: (question: PlanDraftQuestionBase) => void
}

/** One model call (and at most one retry) that revises the draft; null when there is no usable draft in the answer or the call failed. */
export async function draftPlanRevision<Q = PlanDraftQuestionBase>(request: PlanRevisionRequest): Promise<PlanDraftTurnOf<Q> | null> {
  const grounding: ChatMessage[] = request.groundingContext
    ? [{ role: 'user', content: `Grounding — real repo state found while preparing this draft:\n${request.groundingContext}` }]
    : []
  return askModel<PlanDraftTurnOf<Q>, null>({
    client: request.client,
    system: request.system ?? PLAN_DRAFT_SYSTEM_PROMPT,
    history: [{ role: 'user', content: describePlanDraft(request.draft) }, ...grounding],
    input: request.userMessage,
    schema: request.schema ?? PLAN_DRAFT_SCHEMA,
    model: request.model,
    onUsage: request.onUsage,
    retryReminder: request.retryReminder ?? PLAN_DRAFT_RETRY_REMINDER,
    read: (parsed) => readPlanDraftTurn<Q>(parsed, request.checkQuestion) ?? undefined,
    onUnusable: { failClosed: () => null },
  })
}
