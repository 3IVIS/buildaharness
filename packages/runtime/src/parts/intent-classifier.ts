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
  const { client, message, system, schema, read, failSafe, model, onUsage, signal } = request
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
      onUnusable: { failClosed: (failure) => failSafe(failure.error) },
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
