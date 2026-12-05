import type { ILLMClient, TokenUsage } from '../llm-client'
import { askModel } from './ask-model'
import { formatPlanProgress, type PlanMode, type PlanRecordBase, type PlanTaskBase, type PlanTaskStatus } from './plans'

/**
 * The remaining plan logic that does not depend on one app's record type: the dependency-graph check, the model's completeness
 * review of a draft, a one-shot plan sketch, a template personalised to a request, the per-step instruction, the old-format
 * migration, the new-record seeds, the file view and the progress summary. The record type is the caller's; these ask only
 * for the fields they read.
 */

/** Errors of a task list's dependency graph: duplicate ids, `depends_on` naming an unknown task, and cycles (iterative DFS, white/grey/black). Empty when valid. */
export function validatePlanTaskGraph(tasks: { id: string; depends_on: string[] }[]): string[] {
  const errors: string[] = []
  const ids = new Set(tasks.map((t) => t.id))

  const seen = new Set<string>()
  for (const t of tasks) {
    if (seen.has(t.id)) errors.push(`Duplicate task id: '${t.id}'`)
    seen.add(t.id)
  }

  for (const t of tasks) {
    for (const depId of t.depends_on) {
      if (!ids.has(depId)) errors.push(`Task '${t.id}' depends_on unknown task '${depId}'`)
    }
  }

  const WHITE = 0
  const GRAY = 1
  const BLACK = 2
  const colour = new Map<string, number>()
  for (const id of ids) colour.set(id, WHITE)
  const adj = new Map<string, string[]>()
  for (const t of tasks) adj.set(t.id, t.depends_on)

  function hasCycleFrom(start: string): boolean {
    const stack: { node: string; children: string[]; idx: number }[] = [{ node: start, children: adj.get(start) ?? [], idx: 0 }]
    colour.set(start, GRAY)
    while (stack.length > 0) {
      const frame = stack[stack.length - 1]
      if (frame.idx < frame.children.length) {
        const child = frame.children[frame.idx]
        frame.idx++
        if (!colour.has(child)) continue // an unknown reference, reported above
        if (colour.get(child) === GRAY) return true
        if (colour.get(child) === WHITE) {
          colour.set(child, GRAY)
          stack.push({ node: child, children: adj.get(child) ?? [], idx: 0 })
        }
      } else {
        colour.set(frame.node, BLACK)
        stack.pop()
      }
    }
    return false
  }

  const cycleReported = new Set<string>()
  for (const id of ids) {
    if (colour.get(id) === WHITE) {
      if (hasCycleFrom(id) && !cycleReported.has(id)) {
        errors.push(`Dependency cycle detected involving task '${id}'`)
        cycleReported.add(id)
      }
    }
  }
  return errors
}

const VERIFY_SCHEMA = {
  type: 'object',
  properties: { findings: { type: 'array', items: { type: 'string' } } },
  required: ['findings'],
}

const VERIFY_SYSTEM_PROMPT =
  'You are reviewing a drafted plan before it is shown to the user for approval — you have no ' +
  'tools, only the plan below. Ask yourself the adversarial-lens question: would completing ' +
  'every listed task actually satisfy the stated success criteria? What, if anything, is ' +
  'missing (a necessary step the plan omits) or extraneous (a task that does not serve the ' +
  'success criteria)? Respond with JSON only, no prose: {"findings": string[]}. Each entry is ' +
  'one short, concrete finding. Return an empty array if the plan looks complete and correctly ' +
  'scoped — do not invent findings just to have something to say.'

type VerifiableTask = { id: string; description: string; depends_on: string[]; riskLevel?: 'LOW' | 'MEDIUM' | 'HIGH' }

function describePlanForVerification(tasks: VerifiableTask[], successCriteria: string, rationale: string): string {
  const lines = tasks.map((t) => `- id: ${t.id}; ${t.description}; depends_on: [${t.depends_on.join(', ')}]; risk: ${t.riskLevel ?? 'LOW'}`)
  return `Success criteria: ${successCriteria}\nRationale: ${rationale}\nTasks:\n${lines.join('\n')}`
}

export type PlanVerificationOutcome =
  | { kind: 'graph_invalid'; errors: string[] }
  | { kind: 'verified'; reviewNotes: string[]; verifiedAt: string }

/**
 * The graph check first (a structural error fails fast: the plan must not be staged), then one bounded model call asking what the
 * plan misses or carries too much of. A failed or malformed call gives no notes, never an error: the review is not a gate.
 */
export async function verifyPlanDraft(
  client: ILLMClient,
  tasks: VerifiableTask[],
  successCriteria: string,
  rationale: string,
  model?: string,
  onUsage?: (usage: TokenUsage) => void,
  now: () => string = () => new Date().toISOString(),
): Promise<PlanVerificationOutcome> {
  const graphErrors = validatePlanTaskGraph(tasks)
  if (graphErrors.length > 0) return { kind: 'graph_invalid', errors: graphErrors }
  const reviewNotes = await askModel<string[]>({
    client,
    system: VERIFY_SYSTEM_PROMPT,
    input: describePlanForVerification(tasks, successCriteria, rationale),
    schema: VERIFY_SCHEMA,
    model,
    onUsage,
    read: (parsed) => {
      const { findings } = parsed as { findings?: unknown }
      return Array.isArray(findings) ? findings.filter((f): f is string => typeof f === 'string') : undefined
    },
    onUnusable: { failOpen: () => [] },
  })
  return { kind: 'verified', reviewNotes, verifiedAt: now() }
}

/** The one-shot sketch's answer. */
export interface PlanSketchResult {
  reply: string
}

const SKETCH_SYSTEM_PROMPT =
  'The user wants a quick, lightweight sketch of how you would approach a request — advice, ' +
  'not a commitment to execute anything. You have NO tools in this call; any grounding context ' +
  'supplied below already reflects a best-effort read of real repo state gathered separately. ' +
  'Reply in plain text with a short proposed task list (a handful of concrete steps, ' +
  'referencing real files/areas when the grounding context supports it) plus one sentence on ' +
  'the overall approach and any real risks or open questions worth flagging. Make your own best ' +
  'judgment call on anything ambiguous rather than asking a clarifying question — this is a ' +
  'one-shot sketch, not a conversation. Do not claim this plan is staged, approved, or about to ' +
  'run — say plainly that it is a sketch for the user to react to, not something you have done ' +
  'or are about to do.'

/** One plain-text sketch of a plan for `request`, optionally grounded. Nothing is stored. A thrown error or an empty reply gives null. */
export async function sketchPlan(
  client: ILLMClient,
  request: string,
  groundingContext: string | undefined,
  model: string | undefined,
  onUsage: ((usage: TokenUsage) => void) | undefined,
): Promise<PlanSketchResult | null> {
  try {
    const messages = [
      { role: 'system' as const, content: SKETCH_SYSTEM_PROMPT },
      ...(groundingContext ? [{ role: 'user' as const, content: `Grounding — real repo state found while preparing this sketch:\n${groundingContext}` }] : []),
      { role: 'user' as const, content: request },
    ]
    const reply = await client.callChatSync(messages, { model, onUsage })
    const trimmed = reply.trim()
    return trimmed ? { reply: trimmed } : null
  } catch {
    return null
  }
}

/** A template as the personalising call needs it. */
export interface PlanTemplateSkeleton {
  name: string
  success_criteria: string
  tasks: { id: string; title: string; depends_on: string[]; risk_level: 'LOW' | 'MEDIUM' | 'HIGH' }[]
}

/** What the personalising call gives back. Each task's risk comes from the template, not the model. */
export interface PersonalisedPlan {
  templateName: string
  successCriteria: string
  tasks: { id: string; description: string; depends_on: string[]; riskLevel: 'LOW' | 'MEDIUM' | 'HIGH' }[]
}

const TEMPLATE_PLAN_SCHEMA = {
  type: 'object',
  properties: {
    tasks: {
      type: 'array',
      items: {
        type: 'object',
        properties: { id: { type: 'string' }, description: { type: 'string' }, depends_on: { type: 'array', items: { type: 'string' } } },
        required: ['id', 'description', 'depends_on'],
      },
    },
  },
  required: ['tasks'],
}

function templateSystemPrompt(template: PlanTemplateSkeleton): string {
  const skeleton = template.tasks.map((t) => `- id: ${t.id}; title: ${t.title}; depends_on: [${t.depends_on.join(', ')}]`).join('\n')
  return (
    `You are adapting a "${template.name}" plan template to a specific user request. ` +
    `Here is the template's task skeleton — keep the exact same ids and depends_on structure, ` +
    `one output task per skeleton task, but personalize each description to the actual request:\n${skeleton}\n\n` +
    `Success criteria for this kind of plan: ${template.success_criteria}\n\n` +
    'Phrase each `description` starting with the concrete subject or object it acts on (e.g. "the login tests: ' +
    'rerun after the config fix" rather than "rerun the login tests after the config fix"), so later comparisons ' +
    "against this task's completion/failure beliefs share matching vocabulary. " +
    'Respond with JSON only, no prose: {"tasks":[{"id": string, "description": string, "depends_on": ' +
    'string[]}]}. `id` and `depends_on` values must exactly match the skeleton above.'
  )
}

function isRawPlanTask(value: unknown): value is { id: string; description: string; depends_on: string[] } {
  if (typeof value !== 'object' || value === null) return false
  const v = value as Record<string, unknown>
  return typeof v.id === 'string' && typeof v.description === 'string' && Array.isArray(v.depends_on) && v.depends_on.every((d) => typeof d === 'string')
}

/**
 * One model call personalising a template's task skeleton to `message`. Fewer than two usable tasks, or any failure, gives null
 * (the caller falls back to its own decomposition). Each task's risk is the matching skeleton task's, by id, else LOW.
 */
export async function personalisePlanTemplate(client: ILLMClient, message: string, template: PlanTemplateSkeleton, model?: string, onUsage?: (usage: TokenUsage) => void): Promise<PersonalisedPlan | null> {
  return askModel<PersonalisedPlan, null>({
    client,
    system: templateSystemPrompt(template),
    input: message,
    schema: TEMPLATE_PLAN_SCHEMA,
    model,
    onUsage,
    read: (parsed) => {
      const { tasks: answered } = parsed as { tasks?: unknown }
      if (!Array.isArray(answered)) return undefined
      const rawTasks = answered.filter(isRawPlanTask)
      if (rawTasks.length <= 1) return undefined
      const riskByTemplateId = new Map(template.tasks.map((t) => [t.id, t.risk_level]))
      return { templateName: template.name, successCriteria: template.success_criteria, tasks: rawTasks.map((t) => ({ ...t, riskLevel: riskByTemplateId.get(t.id) ?? 'LOW' })) }
    },
    onUnusable: { failOpen: () => null },
  })
}

/** Whether a gate value (`0` / `false` / `off` / `no` / `disabled` off, anything else on, empty on) is on. */
export function defaultOnFlag(raw: string | undefined): boolean {
  const v = String(raw ?? '').trim().toLowerCase()
  if (v === '') return true
  return !['0', 'false', 'off', 'no', 'disabled'].includes(v)
}

/** The instruction that makes one step of an approved plan a distinct piece of work (its `description` may carry why an earlier attempt was rejected). */
export function buildStepInstruction(description: string): string {
  return (
    `[plan step] You are now carrying out ONE step of the user's approved plan: "${description}".\n` +
    `Do this step now and produce its actual result — the deliverable, decision or action it calls for. ` +
    `Do not answer the user's whole request again, do not re-plan, and treat any earlier step in this ` +
    `conversation as already handled. If you genuinely cannot do this step (information or access you ` +
    `lack), say exactly what is missing instead of pretending it is done.`
  )
}

/** A plan record as the pre-`mode` format stored it (`status` instead of `mode`, no `rationale` or `executingOnPlan`). */
export interface LegacyPlanRecordShape<TTask extends PlanTaskBase = PlanTaskBase> {
  templateName: string
  successCriteria: string
  tasks: TTask[]
  status: 'active' | 'done' | 'abandoned'
  createdAt: string
  updatedAt: string
}

/**
 * Maps a stored record, old (`status`) or current (`mode`), to the current shape. A migrated `active` plan keeps going
 * (`executingOnPlan: true`). A record already in the current shape is returned as it is.
 */
export function migrateLegacyPlanRecord<TTask extends PlanTaskBase, TRecord extends PlanRecordBase<TTask> & { rationale: string; createdAt: string }>(record: TRecord | LegacyPlanRecordShape<TTask>): TRecord {
  if ('mode' in record || !('status' in record)) return record as TRecord
  return {
    templateName: record.templateName,
    successCriteria: record.successCriteria,
    rationale: '',
    tasks: record.tasks,
    mode: record.status,
    executingOnPlan: record.status === 'active',
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  } as unknown as TRecord
}

/** A fresh, empty drafting record (`executingOnPlan` false). */
export function newDraftPlanRecord(templateName: string | null, now: () => string = () => new Date().toISOString()): { templateName: string | null; successCriteria: string; rationale: string; tasks: never[]; mode: PlanMode; executingOnPlan: boolean; createdAt: string; updatedAt: string } {
  const at = now()
  return { templateName, successCriteria: '', rationale: '', tasks: [], mode: 'drafting', executingOnPlan: false, createdAt: at, updatedAt: at }
}

/** The human-readable file view written next to a plan's JSON: the progress text, then rationale, review notes and verification time when there are any. Generated only; never read back. */
export function renderPlanFileMarkdown(plan: Pick<PlanRecordBase, 'tasks' | 'templateName' | 'successCriteria' | 'mode' | 'updatedAt'> & { rationale?: string; reviewNotes?: string[]; verifiedAt?: string }): string {
  const lines = [
    `# Plan: ${plan.templateName ?? '(custom)'}`,
    '',
    `_Mode: ${plan.mode} — generated ${plan.updatedAt}. This file is a generated view, not re-parsed if hand-edited; edit the sibling .plan.json instead._`,
    '',
    '```',
    formatPlanProgress(plan),
    '```',
  ]
  if (plan.rationale) lines.push('', '## Rationale', plan.rationale)
  if (plan.reviewNotes && plan.reviewNotes.length > 0) lines.push('', '## Review notes', ...plan.reviewNotes.map((n) => `- ${n}`))
  if (plan.verifiedAt) lines.push('', `_Verified at: ${plan.verifiedAt}_`)
  return `${lines.join('\n')}\n`
}

/** The summary of a plan's tasks a turn result carries: each task's id, text and status, with note, dependencies, cancelled and risk only when set. */
export function summarisePlanTasks<T extends PlanTaskBase & { riskLevel?: 'LOW' | 'MEDIUM' | 'HIGH' }>(tasks: T[]): { id: string; description: string; status: PlanTaskStatus; note?: string; dependsOn?: string[]; cancelled?: boolean; riskLevel?: 'LOW' | 'MEDIUM' | 'HIGH' }[] {
  return tasks.map((t) => ({
    id: t.id,
    description: t.description,
    status: t.status,
    ...(t.statusNote ? { note: t.statusNote } : {}),
    ...(t.depends_on.length > 0 ? { dependsOn: t.depends_on } : {}),
    ...(t.cancelled ? { cancelled: true } : {}),
    ...(t.riskLevel ? { riskLevel: t.riskLevel } : {}),
  }))
}
