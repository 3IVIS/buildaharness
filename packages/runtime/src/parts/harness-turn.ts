// One turn through the 11-layer harness: run it, or resume the run a crash or a pause left behind, with a stored
// checkpoint, a cap on resume attempts, and the paused / completed split. Shared part (parts.harness_turn).
//
// What it owns: the checkpoint key, loading and saving the checkpoint at every iteration, the resume-attempt counter
// (written BEFORE a resume, cleared when one returns), discarding a checkpoint that has failed to resume too often,
// cleanup of both when the turn ends for good, and collecting the layer reports and the last verification result.
// What it does not own: the options themselves. The app builds them (about forty hooks, most behind its own flags and
// its own model calls) and hands them over lazily; the part adds the checkpoint, activity and verification wiring on top.
// `EscalationHalt` is not caught: it propagates, and `keepCheckpointOnError` decides whether its checkpoint survives.
//
// Lives in runtime, not nodes: it needs `MemoryAdapter` and uses the harness package, which runtime already depends on.
import {
  HarnessRuntime,
  saveHarnessCheckpoint,
  loadHarnessCheckpoint,
  deleteHarnessCheckpoint,
  type CheckpointStore,
  type ExperienceStore,
  type HarnessCheckpoint,
  type HarnessRunOptions,
  type HarnessRunOutcome,
  type HarnessRunResult,
  type LayerActivityEvent,
  type ToolExecutorContext,
  type VerificationResult,
} from '@buildaharness/harness'
import type { MemoryAdapter } from '../context'

/** How many resumes of one checkpoint may fail (a process death in between) before it is discarded. */
export const RESUME_ATTEMPT_CAP = 2

/** Where the counter of resume attempts for a session lives in the memory adapter. */
export const resumeAttemptsKey = (sessionId: string): string => `resume-attempts:${sessionId}`

/** The run id of a session's turn; also the checkpoint key. */
export const harnessTurnRunId = (sessionId: string): string => `turn:${sessionId}`

export type HarnessTurnOutcome =
  | { status: 'paused'; checkpoint: HarnessCheckpoint; lastVerification: VerificationResult | null; layerActivity: LayerActivityEvent[] }
  | { status: 'completed'; result: HarnessRunResult; lastVerification: VerificationResult | null; layerActivity: LayerActivityEvent[] }

export interface HarnessTurnStores {
  /** Where the run's checkpoint is kept (key `harness-checkpoint:<runId>`). */
  checkpointStore: CheckpointStore
  /** Holds the resume-attempt counter. */
  memory: MemoryAdapter
}

export interface HarnessTurnParams extends HarnessTurnStores {
  sessionId: string
  /** The objective the harness works toward (the user's message). */
  objective: string
  /** Success criteria for a fresh run; ignored when a checkpoint is resumed. */
  successCriteria: string[]
  /**
   * The run options, built lazily INSIDE the guarded section, so a throw while building them still cleans up. The part
   * adds `runId`, `experienceStore` (when given), the proposer (when given), and its own `onCheckpoint`,
   * `onLayerActivity` and `onVerification`, which keep what they are given and then call the same hooks of `options`.
   */
  options: () => HarnessRunOptions
  experienceStore?: ExperienceStore
  /** The tool executor the harness drives each iteration (`toolExecutors.default`). Absent: whatever `options` set. */
  proposer?: (toolCtx: ToolExecutorContext) => unknown | Promise<unknown>
  /** Default `turn:<sessionId>`. */
  runId?: string
  /** Default RESUME_ATTEMPT_CAP. */
  resumeAttemptCap?: number
  /** Default resumeAttemptsKey. */
  resumeAttemptsKey?: (sessionId: string) => string
  /** Called with each checkpoint just before it is saved (progress, trace). A throw stops the run before the save. */
  onCheckpoint?: (checkpoint: HarnessCheckpoint) => void
  /** A checkpoint failed to resume `failedAttempts` times in a row and was dropped; the turn starts fresh. */
  onCheckpointDiscarded?: (failedAttempts: number) => void
  /** The turn returned (paused or completed), before the result is handed back. For telemetry; it must not throw. */
  onFinished?: (outcome: HarnessTurnOutcome) => void
  /** When the run threw: true keeps the checkpoint (a question for the user, a pause that will be resumed). Default: false. */
  keepCheckpointOnError?: (error: unknown) => boolean
  /** For tests and hosts that wrap the harness. Default: a new HarnessRuntime. */
  runtime?: Pick<HarnessRuntime, 'run' | 'resume'>
}

/**
 * Runs one turn, or resumes the stored run of this session. A pause the options asked for (`shouldPause`) keeps the
 * checkpoint, so the next call resumes it. Any other end, or a throw, deletes the checkpoint and the counter, unless
 * `keepCheckpointOnError` says to keep it. Errors are rethrown unchanged.
 */
export async function runHarnessTurn(params: HarnessTurnParams): Promise<HarnessTurnOutcome> {
  const { sessionId, checkpointStore, memory } = params
  const attemptsKey = (params.resumeAttemptsKey ?? resumeAttemptsKey)(sessionId)
  const cap = params.resumeAttemptCap ?? RESUME_ATTEMPT_CAP
  const runtime = params.runtime ?? new HarnessRuntime()
  const runId = params.runId ?? harnessTurnRunId(sessionId)

  const layerActivity: LayerActivityEvent[] = []
  let lastVerification: VerificationResult | null = null
  let paused = false
  let keep = false

  try {
    const base = params.options()
    const options: HarnessRunOptions = {
      ...base,
      runId,
      ...(params.experienceStore ? { experienceStore: params.experienceStore } : {}),
      ...(params.proposer ? { toolExecutors: { ...base.toolExecutors, default: params.proposer } } : {}),
      onLayerActivity: (event: LayerActivityEvent) => {
        layerActivity.push(event)
        base.onLayerActivity?.(event)
      },
      onVerification: (result: VerificationResult) => {
        lastVerification = result
        base.onVerification?.(result)
      },
      onCheckpoint: (checkpoint: HarnessCheckpoint) => {
        params.onCheckpoint?.(checkpoint)
        return saveHarnessCheckpoint(checkpointStore, checkpoint)
      },
    }

    let prior = await loadHarnessCheckpoint(checkpointStore, runId)
    if (prior) {
      const attempts = ((await memory.get(attemptsKey)) as number | undefined) ?? 0
      if (attempts >= cap) {
        // This checkpoint has already failed to resume (a process death that never reached the cleanup below) enough
        // times in a row that trying again would wedge the session for good. Start fresh instead.
        await deleteHarnessCheckpoint(checkpointStore, runId)
        await memory.delete(attemptsKey)
        params.onCheckpointDiscarded?.(attempts)
        prior = undefined
      } else {
        // Saved BEFORE the resume, not after: only then can a crash during the resume count toward the cap.
        await memory.set(attemptsKey, attempts + 1)
      }
    }
    const outcome: HarnessRunOutcome = prior ? await runtime.resume(prior, options) : await runtime.run(params.objective, params.successCriteria, options)
    // The resume returned normally, paused or completed: the checkpoint is not the problem, so a stale count must not
    // trip the cap on some later unrelated failure.
    if (prior) await memory.delete(attemptsKey)

    if (outcome.status === 'paused') {
      paused = true
      const result: HarnessTurnOutcome = { status: 'paused', checkpoint: outcome.checkpoint, lastVerification, layerActivity }
      params.onFinished?.(result)
      return result
    }
    const result: HarnessTurnOutcome = { status: 'completed', result: outcome.result, lastVerification, layerActivity }
    params.onFinished?.(result)
    return result
  } catch (error) {
    if (params.keepCheckpointOnError?.(error)) keep = true
    throw error
  } finally {
    if (!paused && !keep) {
      await deleteHarnessCheckpoint(checkpointStore, runId).catch(() => {})
      await memory.delete(attemptsKey).catch(() => {})
    }
  }
}

/** Drops the paused run of a session (its checkpoint and its attempt counter), so the next turn starts fresh. */
export async function discardPausedHarnessRun(stores: HarnessTurnStores, sessionId: string, keys: { runId?: string; resumeAttemptsKey?: (sessionId: string) => string } = {}): Promise<void> {
  await deleteHarnessCheckpoint(stores.checkpointStore, keys.runId ?? harnessTurnRunId(sessionId)).catch(() => {})
  await stores.memory.delete((keys.resumeAttemptsKey ?? resumeAttemptsKey)(sessionId)).catch(() => {})
}

/** What a crash or a pause left behind for a session. */
export interface HarnessTurnStatus {
  /** A checkpoint is kept for the session. */
  present: boolean
  stepsUsed?: number
  /** The last node the run reached. */
  currentNode?: string
  /** How many resumes of the checkpoint in a row have failed (a process death in between). */
  failedResumeAttempts: number
}

/** Looks at the run a session left behind without changing anything. */
export async function harnessTurnStatus(stores: HarnessTurnStores, sessionId: string, keys: { runId?: string; resumeAttemptsKey?: (sessionId: string) => string } = {}): Promise<HarnessTurnStatus> {
  const checkpoint = await loadHarnessCheckpoint(stores.checkpointStore, keys.runId ?? harnessTurnRunId(sessionId))
  const failedResumeAttempts = ((await stores.memory.get((keys.resumeAttemptsKey ?? resumeAttemptsKey)(sessionId))) as number | undefined) ?? 0
  return { present: checkpoint !== undefined, stepsUsed: checkpoint?.progress.stepsUsed, currentNode: checkpoint?.progress.nodeExecutionOrder.at(-1), failedResumeAttempts }
}

/** Drops a stuck run (its checkpoint and its failed-resume count) and says what was dropped; nothing is dropped when there was no checkpoint. */
export async function clearHarnessTurn(stores: HarnessTurnStores, sessionId: string, keys: { runId?: string; resumeAttemptsKey?: (sessionId: string) => string } = {}): Promise<{ cleared: boolean; stepsUsed?: number; currentNode?: string }> {
  const runId = keys.runId ?? harnessTurnRunId(sessionId)
  const checkpoint = await loadHarnessCheckpoint(stores.checkpointStore, runId)
  await stores.memory.delete((keys.resumeAttemptsKey ?? resumeAttemptsKey)(sessionId))
  if (!checkpoint) return { cleared: false }
  await deleteHarnessCheckpoint(stores.checkpointStore, runId)
  return { cleared: true, stepsUsed: checkpoint.progress.stepsUsed, currentNode: checkpoint.progress.nodeExecutionOrder.at(-1) }
}
