// What surrounds one turn of a chat app, whatever the turn does inside: the spend ceiling checked before it starts, the stop that
// ends it at once, the bounded correction retry after it, and the usage added up over every call it made. The turn's own work, the
// ceiling's figures, what a correction says and what is logged or traced stay with the app; this part only orders the waiting,
// racing and counting. Browser-safe: no node imports.
import { raceAbort, TurnAbortedError, type AbortGate } from '../stop'
import { addUsage } from './turn-sequencer'
import type { TokenUsage } from '../llm-client'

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
