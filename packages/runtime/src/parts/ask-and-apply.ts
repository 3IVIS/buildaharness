import type { ChatMessage, ILLMClient, TokenUsage } from '../llm-client'
import { withCallType } from './capped-client'
import { askModel } from './ask-model'

/**
 * Ask a model one structured question, check the shape of the answer, then apply it, or give a failed result. Generic over the app's
 * answer type and result type: the prompt, the schema, the shape check (`read`) and the step that writes (`apply`) are the app's;
 * the call, its call type, the tolerant JSON reading and the failure handling are shared. Nothing is thrown for a model that fails
 * or answers with something unusable: that is the app's own failed result.
 */

export interface AskAndApplyQuestion {
  client: ILLMClient
  /** The step's own call type, so its calls are counted under it. */
  callType: string
  system: string
  /** The user message: a string as it is, anything else as JSON. */
  input: string | object
  schema: Record<string, unknown>
  model?: string
  onUsage?: (usage: TokenUsage) => void
  /** Messages placed between the system prompt and the input. */
  history?: readonly ChatMessage[]
  signal?: AbortSignal
}

export interface AskAndApply<A, R> extends AskAndApplyQuestion {
  /** The parsed JSON as the answer type, or undefined when its shape is wrong. */
  read: (parsed: unknown) => A | undefined
  /** Uses a checked answer. An error it throws is the app's: it is not turned into a failed result. */
  apply: (answer: A) => R | Promise<R>
  /** The result when there is no usable answer. `reason` is the error's message, or that the answer could not be read. */
  failed: (reason: string) => R
}

export type AskChecked<A> = { ok: true; answer: A } | { ok: false; reason: string }

export const ANSWER_UNREADABLE = 'The answer could not be read.'

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/** The first two steps alone: ask and check the shape. A step that asks several times (batches) uses this and applies once at the end. */
export function askChecked<A>(request: AskAndApplyQuestion & { read: (parsed: unknown) => A | undefined }): Promise<AskChecked<A>> {
  const { callType, client, read, ...question } = request
  return askModel<AskChecked<A>, AskChecked<A>>({
    ...question,
    client: withCallType(client, callType),
    read: (parsed) => {
      const answer = read(parsed)
      return answer === undefined ? undefined : { ok: true as const, answer }
    },
    onUnusable: {
      failClosed: (failure) => ({ ok: false as const, reason: failure.kind === 'rejected' ? ANSWER_UNREADABLE : messageOf(failure.error) }),
    },
  })
}

export async function askAndApply<A, R>(request: AskAndApply<A, R>): Promise<R> {
  const { apply, failed, ...question } = request
  const checked = await askChecked<A>(question)
  return checked.ok ? apply(checked.answer) : failed(checked.reason)
}
