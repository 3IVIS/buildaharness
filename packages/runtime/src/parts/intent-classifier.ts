// Reading what a user message asks for: one structured model call whose answer has many fields. The app supplies the prompt, the
// answer schema, how its fields are read and what the safe answer is when nothing usable comes back; this part supplies the call,
// the failure direction (never an answer that looks safe), the risk vocabulary and the helpers that every such reader needs.
import type { ILLMClient, TokenUsage } from '../llm-client'
import { TurnAbortedError } from '../stop'
import { askModel } from './ask-model'

/** `UNKNOWN` is never an answer of the model: it is what a failed classification says, so a caller routes it to its most careful branch. */
export type IntentRiskLevel = 'LOW' | 'MEDIUM' | 'HIGH' | 'UNKNOWN'

/** The risk levels a task graph knows. */
export type TaskRiskLevel = 'LOW' | 'MEDIUM' | 'HIGH'

/** A risk that could not be assessed is treated as the highest one where a task graph needs a level. */
export function toTaskRiskLevel(riskLevel: IntentRiskLevel): TaskRiskLevel {
  return riskLevel === 'UNKNOWN' ? 'HIGH' : riskLevel
}

/**
 * The risk fields of a classification that failed: unknown, and approval required. Not `LOW`, because a failed classification means the
 * risk is unknown, not that it was found safe. `cause`, when given, is explained by `explain` (or its message) and added to the reason.
 */
export function failSafeRisk(reason: string, cause?: unknown, explain?: (cause: unknown) => string): { riskLevel: 'UNKNOWN'; riskReason: string; requiresApproval: true } {
  const why = cause === undefined ? '' : ` (${explain ? explain(cause) : cause instanceof Error ? cause.message : String(cause)})`
  return { riskLevel: 'UNKNOWN', riskReason: `${reason}${why}`, requiresApproval: true }
}

/** The system prompt followed by the lines that depend on this one message (state of the session, earlier answers). Empty lines are left out. */
export function buildIntentPrompt(system: string, context: string, ...notes: string[]): string {
  return `${system}\n\n${context}${notes.join('')}`
}

export interface IntentRequest<C> {
  client: ILLMClient
  /** What to classify. */
  message: string
  /** The prompt, or a function that builds it (run inside the guarded call: a throw becomes the safe answer). */
  system: string | (() => string)
  /** The JSON schema of the answer, or a function that builds it. Not every backend enforces it, so `read` still checks. */
  schema: Record<string, unknown> | (() => Record<string, unknown>)
  /** Turns the parsed answer into the classification; `null` or `undefined` means not usable, and so does a throw. */
  read: (parsed: unknown) => C | null | undefined
  /** The classification when no usable answer came back, with the error when there was one. It must name the risk as unknown. */
  failSafe: (cause?: unknown) => C
  /** The call itself failed (no network, a rejected key, a stall), as opposed to a reply that cannot be used. `failSafe` still gives the classification. */
  onCallFailed?: (error: unknown) => void
  model?: string
  onUsage?: (usage: TokenUsage) => void
  /** Aborting ends the call and throws TurnAbortedError: a stop is not an answer. */
  signal?: AbortSignal
}

/**
 * One model call. Whatever goes wrong (the call, the reading, the shape) gives `failSafe`; it never throws, except for a stop. Retrying a
 * stalled call is the caller's client policy, not done here, so waits do not multiply.
 */
export async function classifyIntent<C>(request: IntentRequest<C>): Promise<C> {
  const { client, message, system, schema, read, failSafe, onCallFailed, model, onUsage, signal } = request
  try {
    return await askModel<C>({
      client,
      system: typeof system === 'function' ? system() : system,
      input: message,
      schema: typeof schema === 'function' ? schema() : schema,
      model,
      onUsage,
      signal,
      read: (parsed) => read(parsed) ?? undefined,
      onUnusable: {
        failClosed: (failure) => {
          if (failure.kind === 'call_failed') onCallFailed?.(failure.error)
          return failSafe(failure.error)
        },
      },
    })
  } catch (err) {
    if (err instanceof TurnAbortedError) throw err
    return failSafe(err)
  }
}

/** Each value in `1..max` once, in first-seen order; anything else (a non-integer, a number out of range, a non-number) is dropped. */
export function readIndexList(value: unknown, max: number): number[] {
  if (!Array.isArray(value)) return []
  return [...new Set((value as unknown[]).filter((n): n is number => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= max))]
}

/** Non-blank strings, trimmed, at most `limit` of them. Not an array gives none. */
export function readTrimmedStrings(value: unknown, limit: number): string[] {
  if (!Array.isArray(value)) return []
  return (value as unknown[])
    .filter((c): c is string => typeof c === 'string' && c.trim() !== '')
    .map((c) => c.trim())
    .slice(0, limit)
}

/** The value when it is one of `allowed`, else `fallback`. */
export function readOneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return (allowed as readonly unknown[]).includes(value) ? (value as T) : fallback
}

/** Whether following `depends_on` from any task comes back to it. */
export function hasDependencyCycle(tasks: ReadonlyArray<{ id: string; depends_on: string[] }>): boolean {
  const byId = new Map(tasks.map((t) => [t.id, t]))
  const state = new Map<string, 1 | 2>()
  const visit = (id: string): boolean => {
    if (state.get(id) === 2) return false
    if (state.get(id) === 1) return true
    state.set(id, 1)
    for (const d of byId.get(id)?.depends_on ?? []) if (visit(d)) return true
    state.set(id, 2)
    return false
  }
  return tasks.some((t) => visit(t.id))
}

/**
 * A model's task list made safe for a task graph: a repeated id keeps the first, a dependency on a task that is not in the list (or on itself)
 * is dropped, and a cycle falls back to the listed order (each task depends on the one before it), which is the sequence the prompt asks for.
 */
export function sanitizeTaskDependencies<T extends { id: string; depends_on: string[] }>(tasks: T[]): T[] {
  const seen = new Set<string>()
  const unique = tasks.filter((t) => (seen.has(t.id) ? false : (seen.add(t.id), true)))
  const cleaned = unique.map((t) => {
    const deps = [...new Set(t.depends_on.filter((d) => seen.has(d) && d !== t.id))]
    return deps.length === t.depends_on.length ? t : { ...t, depends_on: deps }
  })
  return hasDependencyCycle(cleaned) ? cleaned.map((t, i) => ({ ...t, depends_on: i === 0 ? [] : [cleaned[i - 1]!.id] })) : cleaned
}

// -- declared judgements and the notes that tell the classifier about the session ----------------------------------------------------
// A classifier answers more than a risk level: whether the message is a trivial question, asks for a reminder, names sub-tasks, matches a plan
// template, asks about the plan, states or lifts a constraint, and so on. A design lists these fields as data (`JudgementSpec`); this part builds
// the answer schema from the list, reads the answer by the same rules every time (a flag that does not apply is false, a bad choice is the
// fallback, a list is trimmed and capped, an index list is bounded, a malformed task is dropped) and gives the careful answer when the call fails.

/** When a judgement counts. Every given condition must hold; otherwise the judgement reads as its not-applicable value (false, an empty list, nothing). */
export interface JudgementWhen {
  /** `true`: only while a plan is active; `false`: only while none is. */
  plan?: boolean
  /** Only when the risk level is LOW. */
  low_risk?: boolean
  /** Only when this other flag (by id) is true. */
  flag?: string
  /** Only when this other judgement (by id) is false, empty or absent. */
  unless?: string
}

export interface JudgementSpec {
  id: string
  kind: 'flag' | 'choice' | 'strings' | 'indices' | 'name' | 'tasks' | 'records'
  /** What the model is told this field is (carried in the schema as its description). */
  help?: string
  /** An answer without a usable value makes the whole classification unusable. */
  required?: boolean
  /** With `required`: the field is listed as required in the answer schema, but a missing or unusable value reads as the fallback instead of discarding the classification. */
  lenient?: boolean
  /** The field is left out of the result when it does not apply, instead of being false or empty. */
  optional?: boolean
  when?: JudgementWhen
  /** `choice`: the allowed values; `name`: the allowed names (the answer may also be null). */
  choices?: string[]
  /** `flag`: the value when the answer has none (default false); `choice`: the value for an unusable answer. */
  fallback?: boolean | string
  /** `strings`: the most items kept. */
  limit?: number
  /** `indices`: the list the numbers point into, a `strings` judgement (its answered length) or a note's list (the length it showed). */
  of?: string
  /** `records`: the fields of one entry of the list. */
  fields?: RecordField[]
}

/** One field of an entry of a `records` judgement (for example one fact the message states). */
export interface RecordField {
  id: string
  type: 'string' | 'boolean' | 'choice'
  /** `choice`: the allowed values. */
  choices?: string[]
  /** Listed as required in the schema of one entry. */
  required?: boolean
  /** The entry is dropped when this field is missing or unusable. A field that is not strict is only checked when it is present. */
  strict?: boolean
  /** `string`: the text must not be empty. */
  nonempty?: boolean
}

/** What a judgement is read against. */
export interface JudgementContext {
  hasActivePlan: boolean
  riskLevel: string
  /** How many items each list shown to the classifier had (`standing_constraints`, `known_fact_keys`). */
  listed?: Record<string, number>
}

const TASK_ANSWER = {
  type: 'object',
  properties: { id: { type: 'string' }, description: { type: 'string' }, depends_on: { type: 'array', items: { type: 'string' } }, riskLevel: { type: 'string', enum: ['LOW', 'MEDIUM', 'HIGH'] } },
  required: ['id', 'description', 'depends_on', 'riskLevel'],
}

/** The `properties` and `required` of the answer schema for the declared judgements. */
export function judgementSchema(specs: readonly JudgementSpec[]): { properties: Record<string, unknown>; required: string[] } {
  const properties: Record<string, unknown> = {}
  for (const s of specs) {
    const described = s.help ? { description: s.help } : {}
    if (s.kind === 'flag') properties[s.id] = { type: 'boolean', ...described }
    else if (s.kind === 'choice') properties[s.id] = { type: 'string', enum: [...(s.choices ?? [])], ...described }
    else if (s.kind === 'strings') properties[s.id] = { type: 'array', items: { type: 'string' }, ...described }
    else if (s.kind === 'indices') properties[s.id] = { type: 'array', items: { type: 'integer' }, ...described }
    else if (s.kind === 'name') properties[s.id] = { type: ['string', 'null'], enum: [...(s.choices ?? []), null], ...described }
    else if (s.kind === 'records') {
      const fields = s.fields ?? []
      const item = { type: 'object', properties: Object.fromEntries(fields.map((f) => [f.id, f.type === 'boolean' ? { type: 'boolean' } : f.type === 'choice' ? { type: 'string', enum: [...(f.choices ?? [])] } : { type: 'string' }])), required: fields.filter((f) => f.required).map((f) => f.id) }
      properties[s.id] = { type: 'array', items: item, ...described }
    } else properties[s.id] = { type: 'array', items: TASK_ANSWER, ...described }
  }
  return { properties, required: specs.filter((s) => s.required).map((s) => s.id) }
}

/** The judgements of a failed classification: the careful side of each (a flag its fallback, a choice its fallback, lists empty, a name nothing). */
export function failSafeJudgements(specs: readonly JudgementSpec[]): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const s of specs) {
    if (s.optional) continue
    if (s.kind === 'flag') out[s.id] = typeof s.fallback === 'boolean' ? s.fallback : false
    else if (s.kind === 'choice') out[s.id] = s.fallback ?? s.choices?.[0] ?? ''
    else if (s.kind === 'strings' || s.kind === 'indices' || s.kind === 'records') out[s.id] = []
    else out[s.id] = null
  }
  return out
}

const isTaskAnswer = (value: unknown): value is { id: string; description: string; depends_on: string[]; riskLevel: TaskRiskLevel } => {
  if (typeof value !== 'object' || value === null) return false
  const v = value as Record<string, unknown>
  return typeof v.id === 'string' && typeof v.description === 'string' && (v.riskLevel === 'LOW' || v.riskLevel === 'MEDIUM' || v.riskLevel === 'HIGH') && Array.isArray(v.depends_on) && v.depends_on.every((d) => typeof d === 'string')
}

const isRecordAnswer = (value: unknown, fields: readonly RecordField[]): boolean => {
  if (typeof value !== 'object' || value === null) return false
  const v = value as Record<string, unknown>
  return fields.every((f) => {
    const x = v[f.id]
    if (x === undefined) return !f.strict
    if (f.type === 'boolean') return typeof x === 'boolean'
    if (f.type === 'choice') return typeof x === 'string' && (f.choices ?? []).includes(x)
    return typeof x === 'string' && (!f.nonempty || x !== '')
  })
}

const truthy = (value: unknown): boolean => (Array.isArray(value) ? value.length > 0 : value !== undefined && value !== null && value !== false)

/**
 * The judgements of one parsed answer, in the order declared (a later one may depend on an earlier one), or `null` when a required one is
 * missing or of the wrong kind. A malformed optional field degrades to its not-applicable value and never discards the rest.
 */
export function readJudgements(parsed: unknown, specs: readonly JudgementSpec[], context: JudgementContext): Record<string, unknown> | null {
  const raw = (parsed ?? {}) as Record<string, unknown>
  const out: Record<string, unknown> = {}
  for (const s of specs) {
    const value = raw[s.id]
    if (s.required && !s.lenient) {
      const ok = s.kind === 'flag' ? typeof value === 'boolean' : s.kind === 'name' ? value === null || typeof value === 'string' : s.kind === 'choice' ? typeof value === 'string' : true
      if (!ok) return null
    }
    const w = s.when
    const applies = !w || ((w.plan === undefined || w.plan === context.hasActivePlan) && (!w.low_risk || context.riskLevel === 'LOW') && (w.flag === undefined || out[w.flag] === true) && (w.unless === undefined || !truthy(out[w.unless])))
    if (s.kind === 'flag') {
      if (s.optional) {
        if (applies && typeof value === 'boolean') out[s.id] = value
      } else out[s.id] = applies && (typeof value === 'boolean' ? value : typeof s.fallback === 'boolean' ? s.fallback : false)
    } else if (s.kind === 'choice') out[s.id] = readOneOf(value, (s.choices ?? []) as readonly string[], typeof s.fallback === 'string' ? s.fallback : (s.choices?.[0] ?? ''))
    else if (s.kind === 'strings') out[s.id] = applies ? readTrimmedStrings(value, s.limit ?? 10) : []
    else if (s.kind === 'indices') {
      const bound = s.of === undefined ? 0 : Array.isArray(out[s.of]) ? (out[s.of] as unknown[]).length : (context.listed?.[s.of] ?? 0)
      if (s.optional) {
        if (applies && Array.isArray(value)) out[s.id] = readIndexList(value, bound)
      } else out[s.id] = readIndexList(value, bound)
    } else if (s.kind === 'name') out[s.id] = applies && typeof value === 'string' && (s.choices ?? []).includes(value) ? value : null
    else if (s.kind === 'records') out[s.id] = applies && Array.isArray(value) ? value.filter((v) => isRecordAnswer(v, s.fields ?? [])) : []
    else {
      const tasks = Array.isArray(value) ? value.filter(isTaskAnswer) : []
      const clean = tasks.length > 1 ? sanitizeTaskDependencies(tasks) : null
      out[s.id] = clean && clean.length > 1 ? clean : null
    }
  }
  return out
}

/**
 * One note that tells the classifier something about the session. `plan` says whether a plan is active (`active` / `inactive` text); the lists
 * show what the session already holds so the answer can point at it: `standing_constraints` (numbered, so a message can lift one by number) and
 * `known_fact_keys` (`key: text`, so a new value of the same attribute reuses the key). An empty list gives no note. `lead` and `tail` are
 * the app's own words before and after the list.
 */
export interface IntentContextNote {
  id: string
  source: 'plan' | 'standing_constraints' | 'known_fact_keys'
  active?: string
  inactive?: string
  lead?: string
  tail?: string
}

/** What the notes are rendered from. */
export interface IntentContextState {
  hasActivePlan: boolean
  standingConstraints?: readonly string[]
  knownFactKeys?: readonly { key: string; text: string }[]
}

/** How many items each list note shows: what an `indices` judgement is bounded by. */
export function intentContextCounts(state: IntentContextState): Record<string, number> {
  return { standing_constraints: state.standingConstraints?.length ?? 0, known_fact_keys: state.knownFactKeys?.length ?? 0 }
}

/** The text of each note, in order (an empty string for a note with nothing to show). */
export function renderIntentContext(notes: readonly IntentContextNote[], state: IntentContextState): string[] {
  return notes.map((n) => {
    if (n.source === 'plan') return (state.hasActivePlan ? n.active : n.inactive) ?? ''
    const items = n.source === 'standing_constraints' ? (state.standingConstraints ?? []).map((c, i) => `${i + 1}. ${c}`) : (state.knownFactKeys ?? []).map((k) => `- ${k.key}: ${k.text}`)
    return items.length === 0 ? '' : `${n.lead ?? ''}${items.join('\n')}${n.tail ?? ''}`
  })
}

/** The whole prompt: the system text, then the notes in the shape `buildIntentPrompt` gives (the first note is the context line). */
export function buildIntentPromptFromNotes(system: string, notes: readonly IntentContextNote[], state: IntentContextState): string {
  const [context = '', ...rest] = renderIntentContext(notes, state)
  return buildIntentPrompt(system, context, ...rest)
}

// -- standing constraints ------------------------------------------------------------------------------------------------------------
// A rule the person states ("do not use tabs", "keep it under 100 words") can govern the rest of the session. The classifier says which rules
// the message states, which of them are meant to last and which earlier rules it lifts (by the number it was shown); these functions keep the list.

/** The most standing constraints kept; the oldest drop first. */
export const MAX_STANDING_CONSTRAINTS = 8

/** The list plus the new ones: trimmed, without repeats (compared in lower case; a restated one moves to the end), the newest last, at most `max`. */
export function mergeStandingConstraints(existing: readonly string[], incoming: readonly string[], max: number = MAX_STANDING_CONSTRAINTS): string[] {
  const merged: string[] = []
  for (const raw of [...existing, ...incoming]) {
    const text = typeof raw === 'string' ? raw.trim() : ''
    if (!text) continue
    const at = merged.findIndex((c) => c.toLowerCase() === text.toLowerCase())
    if (at >= 0) merged.splice(at, 1)
    merged.push(text)
  }
  return merged.slice(-max)
}

/**
 * The list after one message: first the rules it lifts (1-based positions in the list as it was shown), then the rules it states that are meant
 * to last (`lasting`, 1-based positions in `stated`; absent means every stated rule lasts). Lifting goes first so a rule restated in the same
 * message survives. `null` when nothing changed, so a caller writes only on a change.
 */
export function applyConstraintJudgements(current: readonly string[], judged: { stated?: readonly string[]; lasting?: readonly number[]; lifted?: readonly number[] }, max: number = MAX_STANDING_CONSTRAINTS): string[] | null {
  let next = [...current]
  if (judged.lifted && judged.lifted.length > 0) next = next.filter((_, i) => !judged.lifted!.includes(i + 1))
  const stated = judged.stated ?? []
  if (stated.length > 0) next = mergeStandingConstraints(next, judged.lasting ? stated.filter((_, i) => judged.lasting!.includes(i + 1)) : stated, max)
  return next.length === current.length && next.every((c, i) => c === current[i]) ? null : next
}
