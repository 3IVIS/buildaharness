import { recentResults, type JobContext, type JobEvent, type ResultLine } from '@buildaharness/runtime'
import type { WorkProgress } from './ChatPane'

// Write's view of a job (runtime, parts/job): what an action's work reports with, and how the job's events show in the chat.

/** A stop of either kind: at a step boundary, or a model call cut off by it. Both throw TurnAbortedError. */
export const isStopped = (e: unknown): boolean => e instanceof Error && e.name === 'TurnAbortedError'

/**
 * What an action's work gets to report with. Calling it moves the checklist to `stage`, sets the finer step under it and, with `count`, a
 * "done of total" bar; it throws TurnAbortedError if the writer has pressed Stop, so the work ends at the boundary. `quiet` reports the same
 * without that throw (for a callback inside a loop that would swallow it), and `stopped()` / `signal` let such a loop check for itself.
 */
export interface Step {
  (text: string, stage?: number, count?: readonly [number, number]): void
  quiet(text: string, stage?: number, count?: readonly [number, number]): void
  /** Adds a finished piece of the job (a claim checked) under the bar, as it settles. */
  note(line: ResultLine): void
  stopped(): boolean
  readonly signal: AbortSignal
}

export function jobStep(ctx: JobContext): Step {
  const quiet: Step['quiet'] = (text, stage, count) =>
    ctx.progress(count ? { kind: 'count', label: text, done: count[0], total: count[1], step: stage } : { kind: 'stage', label: text, step: stage })
  return Object.assign(
    (text: string, stage?: number, count?: readonly [number, number]): void => { ctx.checkpoint(); quiet(text, stage, count) },
    { quiet, note: (line: ResultLine): void => ctx.note(line.text, line.tone), stopped: () => ctx.shouldStop(), signal: ctx.signal },
  )
}

/** The progress line after one of the job's events. */
export function applyJobEvent(p: WorkProgress, e: JobEvent): WorkProgress {
  if (e.kind === 'stage' || e.kind === 'count') return { ...p, detail: e.label || undefined, stage: e.step ?? p.stage, count: e.kind === 'count' ? [e.done, e.total] : undefined }
  if (e.kind === 'note') return { ...p, results: recentResults(p.results ?? [], { text: e.text, tone: e.tone ?? 'good' }) }
  if (e.kind === 'stop') return { ...p, stopping: true }
  return p
}
