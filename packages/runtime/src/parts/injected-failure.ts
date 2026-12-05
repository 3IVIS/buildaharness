/**
 * Part (test and benchmark support): a proposer wrapper that makes a stall on purpose. On the first call it seeds recurring same-class records
 * into the run's live failure history, pins the matched failure class and adds one observation; it reports a failed execution for the first
 * iterations; then it lets the real proposer run a bounded number of times and replays the last real answer as a completed execution, so a
 * thrashing run converges without unbounded cost. It exists so a recovery path that only a stall reaches can be measured.
 */
import type { ToolExecutorContext } from '@buildaharness/harness'

export interface InjectedFailureSettings {
  /** How many leading iterations report a failed execution. */
  failIterations: number
  /** Recurring same-class records seeded on the first call. */
  seedFailures: number
  /** How many times the real proposer may run after the failure phase (default 2). */
  maxRealCalls?: number
  /** Called once, the first time the wrapper runs. */
  onInjected?: () => void
  /** The failure symptom text; absent means the generic timeout text. */
  symptom?: string
}

/** The class name, the default texts and the error text are the caller's. */
export interface InjectedFailureWords {
  failureClass: string
  error: string
  seededDescription: string
}

type Proposer = (toolCtx: ToolExecutorContext) => unknown | Promise<unknown>

export function injectFailureIntoProposer(realProposer: Proposer, opts: InjectedFailureSettings, words: InjectedFailureWords): (toolCtx: ToolExecutorContext) => Promise<unknown> {
  const maxRealCalls = Math.max(1, opts.maxRealCalls ?? 2)
  let calls = 0
  let realCallsMade = 0
  let lastRealResult: unknown

  return async (toolCtx: ToolExecutorContext): Promise<unknown> => {
    calls += 1
    const errorText = opts.symptom ?? words.error

    if (calls === 1) {
      opts.onInjected?.()
      const now = new Date().toISOString()
      for (let k = 0; k < opts.seedFailures; k++) {
        toolCtx.failureDiagnostics?.failure_history.push({
          id: `inj-${k}-${Math.random().toString(36).slice(2, 8)}`,
          timestamp: now,
          failure_class: words.failureClass,
          description: opts.symptom ?? words.seededDescription,
          context: { injected: true },
        })
      }
      // Pin the matched failure class so the recovery ladder's own record carries it, or its 'unknown' record would degrade the rebuild.
      if (toolCtx.failureDiagnostics) {
        toolCtx.failureDiagnostics.matched_pattern = { failure_class: words.failureClass, confidence: 1, matched_pattern: 'injected' }
      }
      toolCtx.worldModel.observations.push({
        id: `inj-obs-${Math.random().toString(36).slice(2, 8)}`,
        content: `SYSTEM_ERROR: ${errorText}`,
        source: 'execution_engine',
        recorded_at: now,
      })
    }

    if (calls <= opts.failIterations) return { __harnessExecutionStatus: 'failed', error: errorText }

    if (realCallsMade < maxRealCalls) {
      realCallsMade += 1
      lastRealResult = await realProposer(toolCtx)
      return lastRealResult
    }
    return { __harnessExecutionStatus: 'complete', output: outputOf(lastRealResult) }
  }
}

function outputOf(result: unknown): unknown {
  if (result && typeof result === 'object' && '__harnessExecutionStatus' in result) {
    return (result as { output?: unknown }).output ?? null
  }
  return result ?? null
}
