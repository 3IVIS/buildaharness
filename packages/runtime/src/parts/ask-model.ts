import type { ChatMessage, ILLMClient, TokenUsage } from '../llm-client'
import { raceAbort, TurnAbortedError } from '../stop'
import { parseModelJson } from './model-json'

/**
 * One structured question to a model: send, read the JSON tolerantly, check its shape, and give back a
 * value. What happens when there is no usable answer is stated by the caller; there is no default.
 */

/** What one call to a text model may ask for. A model that cannot honour one ignores it. */
export interface TextModelOptions {
  maxTokens?: number
  temperature?: number
  /** Aborting ends the call. */
  signal?: AbortSignal
}

/**
 * A model reached as a function: no schema, model id or usage report, those belong to whoever built it. `options` is optional, so a
 * function of two parameters is a TextModel too.
 */
export type TextModel = (system: string, user: string, options?: TextModelOptions) => Promise<string>

/** Why there is no usable answer. `content` is the model's reply, when there was one. */
export type UnusableAnswer =
  /** The call itself failed (transport, refusal, spending cap, ...). */
  | { kind: 'call_failed'; error: unknown; content?: undefined }
  /** The reply holds no JSON. */
  | { kind: 'unparseable'; error: unknown; content: string }
  /** The reply is JSON, but `read` returned undefined or threw. */
  | { kind: 'rejected'; error?: unknown; content: string }

/**
 * What the caller gets when the answer is unusable.
 * - `failOpen`: the value that lets work go on as if the check had passed or had not been asked.
 * - `failClosed`: the value that blocks, or asks a person.
 * - `'throw'`: no value. A failed call rethrows its own error; otherwise a ModelAnswerError.
 *
 * `failOpen` and `failClosed` run the same way; the name records the choice where a reader sees it.
 * Either function may itself throw (for example to let one kind of error through).
 */
export type OnUnusable<F> =
  | 'throw'
  | { failOpen: (failure: UnusableAnswer) => F; failClosed?: never }
  | { failClosed: (failure: UnusableAnswer) => F; failOpen?: never }

/** Thrown under `onUnusable: 'throw'` when the model replied but the reply cannot be used. */
export class ModelAnswerError extends Error {
  constructor(
    readonly kind: 'unparseable' | 'rejected',
    readonly content: string,
    options?: { cause?: unknown },
  ) {
    super(kind === 'unparseable' ? 'The model reply holds no JSON' : 'The model reply does not have the expected shape', options)
    this.name = 'ModelAnswerError'
  }
}

interface Question<T, F> {
  system: string
  /** The user message. A string is sent as it is; anything else as JSON. */
  input: string | object
  /** Turns the parsed JSON into the value. Return undefined (or throw) for "not usable". `null` is a value. */
  read: (parsed: unknown) => T | undefined
  onUnusable: OnUnusable<F>
  /** Aborting ends the wait at once and throws TurnAbortedError, whatever `onUnusable` says: a stop is not an answer. */
  signal?: AbortSignal
}

interface ViaClient {
  client: ILLMClient
  ask?: never
  /** JSON schema of the answer, passed as `structuredOutput`. Not every backend enforces it, so `read` still checks. */
  schema: Record<string, unknown>
  /** Model id. */
  model?: string
  /** Passed to the client; called once per call that reports usage. */
  onUsage?: (usage: TokenUsage) => void
  /** Messages placed between the system prompt and `input` (earlier turns, grounding). */
  history?: readonly ChatMessage[]
  /**
   * When set, a reply that is unparseable or rejected is asked for once more, with this appended as a
   * user message. A call that fails is not asked again (see withSideCallPolicy for that).
   */
  retryReminder?: string
}

interface ViaTextModel {
  ask: TextModel
  client?: never
  schema?: never
  model?: never
  onUsage?: never
  history?: never
  retryReminder?: never
}

export type AskModelRequest<T, F = T> = Question<T, F> & (ViaClient | ViaTextModel)

type Attempt<T> = { usable: true; value: T } | { usable: false; failure: UnusableAnswer }

export async function askModel<T, F = T>(request: AskModelRequest<T, F>): Promise<T | F> {
  const { signal, onUnusable } = request
  let result = await attempt(request, [])
  if (!result.usable && result.failure.kind !== 'call_failed' && request.retryReminder !== undefined) {
    result = await attempt(request, [{ role: 'user', content: request.retryReminder }])
  }
  if (signal?.aborted) throw new TurnAbortedError()
  if (result.usable) return result.value

  const { failure } = result
  if (onUnusable === 'throw') {
    if (failure.kind === 'call_failed') throw failure.error
    throw new ModelAnswerError(failure.kind, failure.content, { cause: failure.error })
  }
  return (onUnusable.failOpen ?? onUnusable.failClosed)(failure)
}

async function attempt<T, F>(request: AskModelRequest<T, F>, extra: ChatMessage[]): Promise<Attempt<T>> {
  const { signal } = request
  if (signal?.aborted) throw new TurnAbortedError()

  let content: string
  try {
    const work = send(request, extra)
    content = await (signal ? raceAbort(work, signal) : work)
  } catch (error) {
    if (signal?.aborted) throw new TurnAbortedError()
    return { usable: false, failure: { kind: 'call_failed', error } }
  }

  let parsed: unknown
  try {
    parsed = parseModelJson(content)
  } catch (error) {
    return { usable: false, failure: { kind: 'unparseable', error, content } }
  }

  try {
    const value = request.read(parsed)
    return value === undefined ? { usable: false, failure: { kind: 'rejected', content } } : { usable: true, value }
  } catch (error) {
    return { usable: false, failure: { kind: 'rejected', error, content } }
  }
}

async function send<T, F>(request: AskModelRequest<T, F>, extra: ChatMessage[]): Promise<string> {
  const user = typeof request.input === 'string' ? request.input : JSON.stringify(request.input)
  if (request.ask) return request.signal ? request.ask(request.system, user, { signal: request.signal }) : request.ask(request.system, user)

  const { client, schema, model, onUsage, signal, history = [] } = request
  const response = await client.callChatStructured(
    [{ role: 'system', content: request.system }, ...history, { role: 'user', content: user }, ...extra],
    undefined,
    { model, onUsage, ...(signal ? { signal } : {}), structuredOutput: { schema } },
  )
  return response.content
}
