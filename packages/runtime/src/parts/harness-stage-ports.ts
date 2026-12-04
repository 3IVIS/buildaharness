import type { TokenUsage } from '../llm-client'
import { runHarnessStage, type HarnessStageInputs } from './turn-stages'

/** What the turn knows by the time the harness runs, and what a proposer gathered while it ran. */
export interface HarnessStageReads<Src, Bud> {
  /** The sources the draft stage read, before the run. */
  sources: Src[] | undefined
  batchBudgetTrace: Bud | undefined
  /** Set only when a harness-driven proposer dispatches the tool calls: pushed to during the run, read back after it. */
  proposedSources?: Src[]
  /** The batch counterpart, set once the run reached its synthesis step. */
  proposedBatchBudget?: () => Bud | undefined
}

/** What a result builder is given besides the run's outcome: the reads after the run, the usage so far and where to record more. */
export interface HarnessBuildBase<Src, Bud, Usage> {
  sources: Src[] | undefined
  batchBudgetTrace: Bud | undefined
  usageTotal: Usage
  onUsage(usage: TokenUsage): void
}

export interface HarnessStagePorts<Out extends { status: string }, R, Src, Bud, Usage, Stop> {
  reads: HarnessStageReads<Src, Bud>
  /** Runs the harness with the sources read so far (the app builds its options). */
  run(sources: Src[] | undefined): Promise<Out>
  usageTotal(): Usage
  onUsage(usage: TokenUsage): void
  buildPaused(base: HarnessBuildBase<Src, Bud, Usage>, outcome: Extract<Out, { status: 'paused' }>): Promise<R>
  buildSuccess(base: HarnessBuildBase<Src, Bud, Usage>, outcome: Exclude<Out, { status: 'paused' }>): Promise<R>
  /** The review reasons no proposer drained, or undefined when there are none. */
  undrainedReview(): string | undefined
  /** Puts the review notice on a built result. */
  withReviewNotice(result: R, notice: string): R
  askModeEnabled: boolean
  stageQuestions: HarnessStageInputs<Out, R>['stageQuestions']
  escalated: HarnessStageInputs<Out, R>['escalated']
  /** Reads an error as the harness-driven tool loop stopping for approval: what the stop holds, or undefined for any other error. */
  asLoopStop(err: unknown): Stop | undefined
  /** What must happen before the stop's result is built (awaited before the cleanup). */
  beforeStopResult(stop: Stop): Promise<unknown>
  stopResult(stop: Stop): R | Promise<R>
  cleanup(): void
}

/**
 * The inputs of the shared harness stage over one turn's reads and ports: what a proposer gathered is read back after the run (a sources
 * list that stayed empty means none), each result builder gets the reads, usage and usage sink so the app lists only what is its own, the
 * review notice is added only when a note was never drained, and a tool loop's stop for approval goes through `asLoopStop`.
 */
export function harnessStageInputs<Out extends { status: string }, R, Src, Bud, Usage, Stop>(ports: HarnessStagePorts<Out, R, Src, Bud, Usage, Stop>): HarnessStageInputs<Out, R> {
  const read = { sources: ports.reads.sources, batchBudgetTrace: ports.reads.batchBudgetTrace }
  const base = (): HarnessBuildBase<Src, Bud, Usage> => ({ sources: read.sources, batchBudgetTrace: read.batchBudgetTrace, usageTotal: ports.usageTotal(), onUsage: ports.onUsage })
  return {
    run: () => ports.run(read.sources),
    // The proposed sources are only set on the harness-driven path and only filled once the run dispatched tool calls through the proposer.
    afterRun: () => {
      if (ports.reads.proposedSources) read.sources = ports.reads.proposedSources.length > 0 ? ports.reads.proposedSources : undefined
      if (ports.reads.proposedBatchBudget) read.batchBudgetTrace = ports.reads.proposedBatchBudget()
    },
    buildPaused: (outcome) => ports.buildPaused(base(), outcome),
    buildSuccess: (outcome) => ports.buildSuccess(base(), outcome),
    decorate: (built) => {
      const notice = ports.undrainedReview()
      return notice === undefined ? built : ports.withReviewNotice(built, notice)
    },
    askModeEnabled: ports.askModeEnabled,
    stageQuestions: ports.stageQuestions,
    escalated: ports.escalated,
    stoppedLoop: async (err) => {
      const stop = ports.asLoopStop(err)
      if (stop === undefined) return undefined
      await ports.beforeStopResult(stop)
      return () => ports.stopResult(stop)
    },
    cleanup: ports.cleanup,
  }
}

/** The harness stage over the ports above: one run, and the result for each way it ends. */
export function runHarnessStageWithPorts<Out extends { status: string }, R, Src, Bud, Usage, Stop>(ports: HarnessStagePorts<Out, R, Src, Bud, Usage, Stop>): Promise<R> {
  return runHarnessStage(harnessStageInputs(ports))
}
