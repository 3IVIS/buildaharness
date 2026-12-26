import type { AskQuestion } from '@buildaharness/harness'
import type { ChatMessage, ILLMClient, TokenUsage } from '../llm-client'
import type { LogRecord } from './change-log'
import type { BatchPreview, BatchReason, OperationBatch } from './operation-batch'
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
      failClosed: (failure) => ({ ok: false as const, reason: failure.kind === 'call_failed' ? messageOf(failure.error) : ANSWER_UNREADABLE }),
    },
  })
}

export async function askAndApply<A, R>(request: AskAndApply<A, R>): Promise<R> {
  const { apply, failed, ...question } = request
  const checked = await askChecked<A>(question)
  return checked.ok ? apply(checked.answer) : failed(checked.reason)
}

// A change asked of a model as typed operations: checked by an operation batch (operation-batch.ts), the reasons sent back once,
// then previewed or applied all or none. Questions the model has come back first, for the caller to stage (ask-clarification.ts).

export const DEFAULT_RETRY_INSTRUCTION = 'The previous answer was rejected for the reasons given. Answer the request again, correcting them.'

export interface AskForChanges<A, Op, S> extends AskAndApplyQuestion {
  /** The parsed JSON as the answer type, or undefined when its shape is wrong. */
  read: (parsed: unknown) => A | undefined
  /** The operations of a checked answer. */
  operations: (answer: A) => readonly Op[]
  /** The questions of a checked answer. Any question means nothing is previewed or changed. */
  questions?: (answer: A) => AskQuestion[] | undefined
  batch: OperationBatch<S, Op>
  /** `propose`: stop at the preview. `apply`: make the changes. */
  mode: 'apply' | 'propose'
  /** The name of the change in the log. */
  label: string
  /** The line that says what changed, from the operations that were applied. */
  describe: (ops: readonly Op[]) => string
  confirmed?: boolean
  /** Sent with the reasons on the second try. */
  retryInstruction?: string
}

export interface ChangeProposal<Op, S> {
  ops: readonly Op[]
  preview: Extract<BatchPreview<S>, { status: 'ready' }>
}

export type AppliedChange<Op, S> =
  | { status: 'applied'; record: LogRecord<S>; ops: readonly Op[]; line: string }
  /** The proposal is returned so the person can confirm it. */
  | { status: 'needs_confirmation'; proposal: ChangeProposal<Op, S> }
  | { status: 'nothing' | 'stale' | 'over_ceiling' }
  | { status: 'failed'; reason: string; left?: string[]; actionId?: string }

export type ChangeAnswer<A, Op, S> = { answer: A } & (
  | { status: 'questions'; questions: AskQuestion[] }
  | { status: 'proposed'; proposal: ChangeProposal<Op, S> }
  | AppliedChange<Op, S>
)

export type AskForChangesResult<A, Op, S> =
  | ChangeAnswer<A, Op, S>
  /** Refused twice. */
  | { status: 'rejected'; reasons: BatchReason[]; answer?: A }
  /** No usable answer. */
  | { status: 'failed'; reason: string }

/** Applies a proposed change. Also for a proposal the person accepts later. */
export async function applyProposal<Op, S>(
  batch: OperationBatch<S, Op>,
  proposal: ChangeProposal<Op, S>,
  opts: { label: string; describe: (ops: readonly Op[]) => string; confirmed?: boolean },
): Promise<AppliedChange<Op, S>> {
  const result = await batch.apply(proposal.preview, { label: opts.label, confirmed: opts.confirmed })
  switch (result.status) {
    case 'applied':
      return { status: 'applied', record: result.record, ops: proposal.ops, line: opts.describe(proposal.ops) }
    case 'needs_confirmation':
      return { status: 'needs_confirmation', proposal }
    case 'failed':
      return { status: 'failed', reason: result.error, left: result.left, actionId: result.actionId }
    default:
      return { status: result.status }
  }
}

const noteReply = (client: ILLMClient, replied: () => void): ILLMClient => ({
  ...(client.nativeToolCalls === false ? { nativeToolCalls: false as const } : {}),
  callChat: (...args) => client.callChat(...args),
  callChatSync: (...args) => client.callChatSync(...args),
  async callChatStructured(...args) {
    const response = await client.callChatStructured(...args)
    replied()
    return response
  },
})

/** A stop through `signal` throws TurnAbortedError, as in askModel: nothing is previewed or changed. */
export async function askForChanges<A, Op, S>(request: AskForChanges<A, Op, S>): Promise<AskForChangesResult<A, Op, S>> {
  const { operations, questions, batch, mode, label, describe, confirmed, retryInstruction, ...question } = request
  // Taken before the call, so a change made while the model works makes the result stale.
  const baseRevision = await batch.revision()
  let input = question.input
  let refused: { reasons: BatchReason[]; answer?: A } | undefined

  for (let attempt = 0; attempt < 2; attempt += 1) {
    // Whether the model replied tells a bad answer (asked again) from a failed call (not).
    let replied = false
    const asked = await askChecked<A>({ ...question, input, client: noteReply(question.client, () => { replied = true }) })
    if (asked.ok) {
      const { answer } = asked
      const open = questions?.(answer)
      if (open && open.length > 0) return { status: 'questions', questions: open, answer }
      const ops = operations(answer)
      if (ops.length === 0) return { status: 'nothing', answer }
      const preview = await batch.preview(ops, { baseRevision })
      if (preview.status === 'stale') return { status: 'stale', answer }
      if (preview.status === 'ready') {
        const proposal = { ops, preview }
        if (mode === 'propose') return { status: 'proposed', proposal, answer }
        return { ...(await applyProposal(batch, proposal, { label, describe, confirmed })), answer }
      }
      refused = { reasons: preview.reasons, answer }
    } else {
      if (!replied) return { status: 'failed', reason: asked.reason }
      refused = { reasons: [{ reason: ANSWER_UNREADABLE }] }
    }
    input = {
      request: question.input,
      ...(refused.answer === undefined ? {} : { previousAnswer: refused.answer }),
      rejected: refused.reasons,
      instruction: retryInstruction ?? DEFAULT_RETRY_INSTRUCTION,
    }
  }
  return refused?.answer === undefined ? { status: 'failed', reason: ANSWER_UNREADABLE } : { status: 'rejected', ...refused }
}
