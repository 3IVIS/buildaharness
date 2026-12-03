// What surrounds one turn of a chat app, whatever the turn does inside: the spend ceiling checked before it starts, the stop that
// ends it at once, the bounded correction retry after it, and the usage added up over every call it made. The turn's own work, the
// ceiling's figures, what a correction says and what is logged or traced stay with the app; this part only orders the waiting,
// racing and counting. Browser-safe: no node imports.
import { raceAbort, TurnAbortedError, type AbortGate } from '../stop'
import { addUsage } from './turn-sequencer'
import { askModel } from './ask-model'
import type { ChatMessage, ILLMClient, TokenUsage } from '../llm-client'

/** The answer of a ceiling check: the turn may start, or it may not and why. */
export interface TurnAdmission {
  allowed: boolean
  reason?: string
}

/**
 * Whether a turn may start. `exempt` is for a turn that only continues one that already passed (a resume after an approval, a
 * correction of a reply already given): it is not checked at all, so a ceiling crossed in between cannot leave it stuck. A refused turn
 * is returned as `{ allowed: false, reason }`; nothing is thrown and no model call is made.
 */
export async function admitTurn(params: { exempt: boolean; check: () => Promise<TurnAdmission> }): Promise<TurnAdmission> {
  if (params.exempt) return { allowed: true }
  return params.check()
}

/** The grace a stopped turn is given to die before the next turn arms the gate again. */
export const STOPPED_TURN_GRACE_MS = 10_000

/** What a guarded turn is given to start its work with. */
export type StartTurnWork = <T>(work: () => Promise<T>) => Promise<T>

export interface TurnGuardHandlers<R> {
  /** The result of a stopped turn. Runs once, after the stop has been noted. */
  onStopped: () => R
  /** Called with any other error, before it is rethrown unchanged. */
  onError?: (err: unknown) => void
}

/**
 * Owns the stop of one chat app's turns (one turn at a time). `gate` is the object the app hands to its model client wrapper
 * (`gateLlmClient`), so a stopped turn's later model calls are refused. A stopped turn's work is left to finish on its own; the next
 * turn waits for it, at most `graceMs`, before arming the gate again, so the late work cannot see the new turn's signal.
 */
export class TurnGuard {
  readonly gate: AbortGate = {}
  private stoppedWork: Promise<void> | undefined

  constructor(private readonly graceMs: number = STOPPED_TURN_GRACE_MS) {}

  /**
   * Runs `body` under `signal`. `body` starts its work through the function it is given (checked for an already fired signal, then raced
   * against it); anything in `body` that throws TurnAbortedError, from that race or from a gated model call, ends the turn with
   * `onStopped()`. The gate is disarmed afterwards, except for a stopped turn with work still running, which disarms it when that work ends.
   */
  async run<R>(signal: AbortSignal | undefined, body: (start: StartTurnWork) => Promise<R>, handlers: TurnGuardHandlers<R>): Promise<R> {
    if (this.stoppedWork) await Promise.race([this.stoppedWork, new Promise<void>((r) => setTimeout(r, this.graceMs))])
    this.gate.signal = signal
    let work: Promise<unknown> | undefined
    let stopped = false
    const start: StartTurnWork = async <T>(make: () => Promise<T>): Promise<T> => {
      if (signal?.aborted) throw new TurnAbortedError()
      const turnWork = make()
      work = turnWork
      return signal ? raceAbort(turnWork, signal) : turnWork
    }
    try {
      return await body(start)
    } catch (err) {
      if (err instanceof TurnAbortedError) {
        stopped = true
        if (work) {
          const armed = this.gate.signal
          const settled: Promise<void> = work.then(() => undefined, () => undefined).then(() => {
            if (this.gate.signal === armed) this.gate.signal = undefined
            if (this.stoppedWork === settled) this.stoppedWork = undefined
          })
          this.stoppedWork = settled
        }
        return handlers.onStopped()
      }
      handlers.onError?.(err)
      throw err
    } finally {
      if (!stopped || !work) this.gate.signal = undefined
    }
  }
}

/** The tries left for correcting one message's reply. */
export interface RetryBudget {
  /** Start over for a new message. */
  reset: () => void
  /** Tries left. */
  remaining: () => number
  /** Use one try. */
  take: () => void
}

/** `initial` is what is left before the first reset (a turn that resumes work never resets; default `max`). */
export function createRetryBudget(max: number, initial: number = max): RetryBudget {
  let left = initial
  return { reset: () => { left = max }, remaining: () => left, take: () => { left-- } }
}

/**
 * Whether a finding earns a correction try. A first reply may be corrected for any finding; the reply to a correction only for the
 * findings in `retryAgain` (an unfinished or empty correction), and nothing once the budget is used up.
 */
export function mayRetry(params: { isCorrection: boolean; retryAgain: boolean; remaining: number }): boolean {
  return (!params.isCorrection || params.retryAgain) && params.remaining > 0
}

export interface CorrectionHooks<R> {
  /** The attempt threw. */
  onThrew: (err: unknown) => void
  /** The attempt came back, but not as a finished correction. */
  onUnfinished: (result: R) => void
}

/**
 * One correction attempt that may not replace what was already delivered: the result when `accept` takes it, otherwise `undefined`
 * (a throw or an unaccepted result is reported through the hooks and swallowed, so the caller keeps the delivered answer).
 */
export async function attemptCorrection<R>(attempt: () => Promise<R>, accept: (result: R) => boolean, hooks: CorrectionHooks<R>): Promise<R | undefined> {
  let result: R | undefined
  try {
    result = await attempt()
  } catch (err) {
    hooks.onThrew(err)
  }
  if (result !== undefined && accept(result)) return result
  if (result !== undefined) hooks.onUnfinished(result)
  return undefined
}

/** Usage records added together; undefined when none carried any. A call's cost and cached tokens appear in the total only once reported. */
export function sumUsage(parts: (TokenUsage | undefined)[]): TokenUsage | undefined {
  let total: TokenUsage | undefined
  for (const usage of parts) if (usage) total = addUsage(total, usage)
  return total
}

/** A guard for one app's turns; `graceMs` is how long a turn waits for stopped work (default `STOPPED_TURN_GRACE_MS`). */
export function createTurnGuard(graceMs: number = STOPPED_TURN_GRACE_MS): TurnGuard {
  return new TurnGuard(graceMs)
}

// -- the gate on a message, before anything runs ------------------------------------------------------------------------------------
// A message that is risky enough waits for a person's yes. The decision is made from the risk level and a few flags, never from the model's own
// word that approval is needed; a failed classification (unknown risk) waits too. "Don't ask again" covers only the exact thing a person said yes
// to, is kept in memory only, and is never offered for a risk that could not be assessed. An unclear request is asked about before it is held.

export type MessageGateDecision = 'ALLOW' | 'REQUIRE_APPROVAL'

/** Whether a message waits for a person: an unknown or high risk does, so does a request for several reminders at once. */
export function evaluateMessageGate(input: { riskLevel: string; isBulkReminderRequest?: boolean }): { decision: MessageGateDecision; reason: string } {
  if (input.riskLevel === 'UNKNOWN') return { decision: 'REQUIRE_APPROVAL', reason: 'risk classification failed (fail-safe UNKNOWN): requiring approval rather than assuming safety' }
  if (input.riskLevel === 'HIGH') return { decision: 'REQUIRE_APPROVAL', reason: 'message-level risk classified HIGH' }
  if (input.isBulkReminderRequest === true) return { decision: 'REQUIRE_APPROVAL', reason: 'request looks like more than one reminder created in a single turn' }
  return { decision: 'ALLOW', reason: 'no message-level signal requires approval' }
}

/** Whether "don't ask again" may cover this gate: not when the request could not be assessed at all. */
export function canRememberApproval(riskLevel: string | undefined): boolean {
  return riskLevel !== undefined && riskLevel !== 'UNKNOWN'
}

/** What one "yes, don't ask again" covers. */
export interface ApprovalScope {
  kind: string
  target: string
}

/** The scope of a message-level gate: this exact message (trimmed, case folded) at this risk level; none for an empty message. */
export function scopeOfMessage(riskLevel: string, message: string): ApprovalScope | undefined {
  const text = message.trim().toLowerCase()
  return text ? { kind: 'message', target: JSON.stringify([riskLevel, text]) } : undefined
}

/** The "don't ask again" answers given so far, held in memory only. */
export class ApprovalMemory {
  private readonly scopes = new Set<string>()
  private static key(scope: ApprovalScope): string {
    return `${scope.kind}\u0000${scope.target}`
  }
  remember(scope: ApprovalScope | undefined): void {
    if (scope) this.scopes.add(ApprovalMemory.key(scope))
  }
  covers(scope: ApprovalScope | undefined): boolean {
    return scope !== undefined && this.scopes.has(ApprovalMemory.key(scope))
  }
  clear(): void {
    this.scopes.clear()
  }
  get size(): number {
    return this.scopes.size
  }
}

/** The answer of the check for an unclear request: whether it is, and the one question to ask when it is. */
export interface AmbiguityCheck {
  ambiguous: boolean
  question: string
}

const AMBIGUITY_SCHEMA = { type: 'object', properties: { ambiguous: { type: 'boolean' }, question: { type: 'string' } }, required: ['ambiguous', 'question'], additionalProperties: false }

/** The latest turns of the conversation that the check is shown. */
export const AMBIGUITY_CONTEXT_TURNS = 4

/**
 * One bounded model call: does the request fully determine what to do? `prompt` is the app's wording of that question. It fails open (not
 * ambiguous): holding a request for approval stays the safety net, so a failed check never blocks a clear request. A verdict of "ambiguous"
 * with no question cannot be acted on and counts as not ambiguous.
 */
export async function checkAmbiguity(params: { client: ILLMClient; prompt: string; message: string; recent?: readonly ChatMessage[]; contextTurns?: number; model?: string; onUsage?: (usage: TokenUsage) => void }): Promise<AmbiguityCheck> {
  const notAmbiguous: AmbiguityCheck = { ambiguous: false, question: '' }
  const context = (params.recent ?? [])
    .slice(-(params.contextTurns ?? AMBIGUITY_CONTEXT_TURNS))
    .map((m) => `${m.role}: ${typeof m.content === 'string' ? m.content : ''}`)
    .join('\n')
  return askModel<AmbiguityCheck>({
    client: params.client,
    system: params.prompt,
    input: `${context ? `Recent conversation:\n${context}\n\n` : ''}Current request:\n${params.message}`,
    schema: AMBIGUITY_SCHEMA,
    model: params.model,
    onUsage: params.onUsage,
    read: (parsed) => {
      const p = parsed as { ambiguous?: unknown; question?: unknown } | null
      if (typeof p?.ambiguous !== 'boolean') return undefined
      const question = typeof p.question === 'string' ? p.question.trim() : ''
      return p.ambiguous && question === '' ? notAmbiguous : { ambiguous: p.ambiguous, question }
    },
    onUnusable: { failOpen: () => notAmbiguous },
  })
}

// -- how a turn begins and what its log line says ---------------------------------------------------------------------------------------
// A call into a turn is a new message, the resumption of a turn that paused (a staged action, a question, a plan), the same message run again
// after a message-level approval, or the correction of a reply that was already delivered. What each of them counts, logs and resets follows from
// the call's own fields, so it is decided once here and not by each caller.

/** The fields of a call that tell what kind of entry it is. */
export interface TurnEntryFields {
  pendingActionId?: string
  pendingClarificationId?: string
  planApprovalId?: string
  approved?: boolean
  auditRetry?: boolean
}

export interface TurnEntry {
  /** The same message run again after a message-level approval (not a staged action, question or plan). */
  isGateRetry: boolean
  /** The turn's message was not logged or counted before: not a resumed action, not a gate retry, not a correction. */
  isNewMessage: boolean
  /** The call starts a fresh message for the correction budget and the action record: any call but a resumption of a staged action, a correction or a gate retry. */
  startsMessage: boolean
}

export function classifyTurnEntry(fields: TurnEntryFields): TurnEntry {
  const isGateRetry = fields.approved === true && !fields.pendingActionId && !fields.pendingClarificationId && !fields.planApprovalId
  return {
    isGateRetry,
    isNewMessage: !fields.pendingActionId && !isGateRetry && !fields.auditRetry,
    startsMessage: !fields.pendingActionId && !fields.auditRetry && !(fields.approved === true && !fields.pendingClarificationId && !fields.planApprovalId),
  }
}

/** A notice added to one already there: the two on separate lines, or just the new one. */
export function appendNotice(existing: string | undefined, notice: string): string {
  return existing ? `${existing}\n${notice}` : notice
}

/** The note on a log line that shows whether the backend reports prompt-cache hits: empty until a call reports cached tokens. */
export function cacheNote(usage: TokenUsage | undefined): string {
  return usage?.cachedInputTokens !== undefined ? ` [cached: ${usage.cachedInputTokens}/${usage.inputTokens} input tokens]` : ''
}

/** The log line of a delivered turn: `[status] (risk) [cache note] text`. */
export function replyLogLine(params: { status: string; riskLevel?: string; usage?: TokenUsage; text: string }): string {
  return `[${params.status}]${params.riskLevel ? ` (${params.riskLevel})` : ''}${cacheNote(params.usage)} ${params.text}`
}

/** Usage of `extra` calls added to a turn's own usage (absent stays absent until some call reports). */
export function foldUsage(base: TokenUsage | undefined, extra: readonly TokenUsage[]): TokenUsage | undefined {
  let total = base
  for (const u of extra) total = addUsage(total, u)
  return total
}
