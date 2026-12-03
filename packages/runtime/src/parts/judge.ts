import type { ILLMClient, TokenUsage } from '../llm-client'
import { askModel, type UnusableAnswer } from './ask-model'

/**
 * A judge is one fixed question put to a model: a system prompt, the JSON shape of the answer, how to read it, and the verdict to
 * give when there is no usable answer. Writing it as one definition keeps the prompt, the shape and the fail-safe together, and
 * gives the side-call policy (a scripted or test client answering an inert default) one phrase to recognise it by.
 *
 * The call itself is askModel; a judge adds nothing to it but the definition.
 */
export interface JudgeDefinition<I, V> {
  /** A phrase from the opening of `system`, stable across edits. Scripted clients and spending policy tell this call apart by it. */
  marker: string
  system: string
  /** JSON schema of the answer, passed as `structuredOutput`. Not every backend enforces it, so `read` still checks. */
  schema: Record<string, unknown>
  /** The user message: a string is sent as it is, anything else as JSON. */
  input: (input: I) => string | object
  /** Turns the parsed answer into the verdict; undefined or a throw means not usable. */
  read: (parsed: unknown, input: I) => V | undefined
  /** The verdict when the answer is unusable. `failOpen` lets work go on, `failClosed` blocks or asks; both run the same way. */
  unusable: { failOpen: (failure: UnusableAnswer, input: I) => V } | { failClosed: (failure: UnusableAnswer, input: I) => V }
  /** A verdict that needs no call (nothing to judge). Return undefined to ask. */
  skip?: (input: I) => V | undefined
}

/** What the caller supplies per call: the model and what to report to. */
export interface JudgeCall {
  client: ILLMClient
  model?: string
  onUsage?: (usage: TokenUsage) => void
  signal?: AbortSignal
  /** Ask once more, with this as a user message, when the reply is unparseable or rejected. */
  retryReminder?: string
}

export interface Judge<I, V> {
  readonly marker: string
  readonly system: string
  readonly schema: Record<string, unknown>
  (input: I, call: JudgeCall): Promise<V>
}

/** Defines a judge. Throws at definition when `marker` is not in `system`, so the phrase cannot drift from the prompt. */
export function defineJudge<I, V>(definition: JudgeDefinition<I, V>): Judge<I, V> {
  if (!definition.marker || !definition.system.includes(definition.marker)) {
    throw new Error(`defineJudge: the marker ${JSON.stringify(definition.marker)} is not in the system prompt`)
  }
  const { skip, unusable } = definition
  const run = async (input: I, call: JudgeCall): Promise<V> => {
    const skipped = skip?.(input)
    if (skipped !== undefined) return skipped
    const verdict = 'failOpen' in unusable ? { failOpen: (f: UnusableAnswer) => unusable.failOpen(f, input) } : { failClosed: (f: UnusableAnswer) => unusable.failClosed(f, input) }
    return askModel<V>({
      client: call.client,
      system: definition.system,
      input: definition.input(input),
      schema: definition.schema,
      model: call.model,
      onUsage: call.onUsage,
      ...(call.signal ? { signal: call.signal } : {}),
      ...(call.retryReminder !== undefined ? { retryReminder: call.retryReminder } : {}),
      read: (parsed) => definition.read(parsed, input),
      onUnusable: verdict,
    })
  }
  return Object.assign(run, { marker: definition.marker, system: definition.system, schema: definition.schema })
}

/** The markers of some judges, for a side-call policy table. */
export const judgeMarkers = (judges: ReadonlyArray<{ marker: string }>): string[] => judges.map((j) => j.marker)
