/**
 * **Eval harness only** — the mechanism behind `TurnOptions.__benchmarkInjectedFailure`.
 *
 * The Trajectory Supervisor (the internal plan, ADR-005) is
 * only consulted on the `cannotMakeProgress()` stall edge. A single benchmark turn in the
 * personal-assistant path resolves in 1–2 harness iterations and never reaches that edge,
 * so `supervisorOn` is behaviourally identical to `flagOn` and the S7 Rule-6 delta cannot
 * be measured (see the internal plan S7 note).
 *
 * This wrapper manufactures a genuine stall at the proposer seam: on the first call it
 * seeds `seedFailures` recurring same-class records into the run's live
 * `failureDiagnostics.failure_history` (enough for `failureRecurring()` to trip) and an
 * observation, then reports a failed execution for the first `failIterations` iterations.
 * The harness's own post-verify branch then sees the recurrence, consults the supervisor,
 * and runs its recovery ladder (a GLOBAL task-graph rebuild). Later iterations over the
 * rebuilt graph get the first real proposer result, replayed from cache so each injected
 * task costs at most one real backend call.
 *
 * `ToolExecutorContext` explicitly sanctions a proposer mutating the harness's own live
 * state (see its doc comment in `@buildaharness/harness`'s `execute.ts`).
 */
import type { ToolExecutorContext } from '@buildaharness/harness'
import { injectFailureIntoProposer } from '@buildaharness/runtime'

export interface InjectedFailureOptions {
  /** How many leading harness iterations report a failed execution. */
  failIterations: number
  /** Recurring same-class `failure_history` records seeded on the first call. */
  seedFailures: number
  /**
   * How many times the *real* proposer may run after the failure phase (default 2).
   * The first real call is the derailed attempt; a supervisor recovery (a re-queued
   * leaf after GATHER_EVIDENCE / REDIRECT_STRATEGY, S8) gets a second, fresh call so
   * newly gathered evidence in the WorldModel can actually change the answer. Beyond
   * this the last real result is replayed so a thrashing run still converges without
   * unbounded backend cost.
   */
  maxRealCalls?: number
  /**
   * Called exactly once, the first time the wrapper actually runs (i.e. the failure was really
   * injected into this turn). The benchmark reads it back as `ArmTurnOutput.injectedFailureFired`
   * so `recoveryRate` only counts tasks where the failure genuinely fired for this arm — not
   * every task that merely *declares* an `injectedFailure` (see
   * the internal plan F2).
   */
  onInjected?: () => void
  /**
   * The failure symptom text (a paraphrase of a known class, a missing resource, a rate limit…).
   * Becomes the seeded records' description, the observation and the failed execution's error, so
   * failure matching sees the task's own wording. Absent = the generic ETIMEDOUT text.
   */
  symptom?: string
}

const INJECTED_FAILURE_CLASS = 'injected_persistent_tool_failure'
const INJECTED_ERROR = 'injected: persistent tool failure (ETIMEDOUT)'

type Proposer = (toolCtx: ToolExecutorContext) => unknown | Promise<unknown>

export function wrapProposerWithInjectedFailure(
  realProposer: Proposer,
  opts: InjectedFailureOptions,
): (toolCtx: ToolExecutorContext) => Promise<unknown> {
  // The mechanism is the shared injected_failure part; the class name and the texts are this benchmark's.
  return injectFailureIntoProposer(realProposer, opts, {
    failureClass: INJECTED_FAILURE_CLASS,
    error: INJECTED_ERROR,
    seededDescription: 'injected: persistent read failure (request timed out)',
  })
}
