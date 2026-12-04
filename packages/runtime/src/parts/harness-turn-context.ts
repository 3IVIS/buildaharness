// What one harness turn needs around its options: the escalation plans (opening, as-after-a-failure, shadow, live), the facts that
// seed the beliefs, the telemetry rows of the turn, and the notes of tasks the completion check refused. The harness takes the
// options; the app decides how a plan is resolved, which facts count and where telemetry rows go. What is the same in every app is
// the shape, and it is here: a plan resolved once, the failure-matcher judged as it stands after one failure (first in the call
// budget), the shadow decision of adaptive recorded next to a shadow run, a live plan re-resolved with fresh failure counts; prior
// facts re-seeded once, then only this turn's; one telemetry row per turn with a unique id, a feedback row against the previous
// turn, a shadow row under shadow mode; never throwing. Generic over the fact type and the signals, with the resolver, the filters
// and the sink as ports. Shared part (parts.harness_turn_context).
import {
  LAYER_CALL_COST,
  buildLayerOutcomeRow,
  buildShadowRow,
  buildFeedbackRow,
  type LayerActivityEvent,
  type LayerDecision,
  type LayerPolicyMode,
  type PolicyBudget,
  type LayerTelemetryRow,
  type RunState,
  type VerificationResult,
} from '@buildaharness/harness'
import type { EscalationPlan } from './layer-policy'

// ---- escalation plans ----

/** Resolves a plan for a mode, the run state, and (for the failure plan) an extra budget: `priority` layers spend the call budget first. The app binds its signals, its opt-in layers and its budget. */
export type ResolvePlan = (mode: LayerPolicyMode, state: RunState | undefined, extra?: Pick<PolicyBudget, 'priority'>) => EscalationPlan

export interface TurnPlansOptions {
  mode: LayerPolicyMode
  /** The turn's opening run state; undefined: no failure plan and no shadow decision (the plan is the opening one). */
  runState: RunState | undefined
  resolve: ResolvePlan
  /** The layer judged as it stands after a failure, first in the budget. Default `failure_match`. */
  failureLayer?: NonNullable<PolicyBudget['priority']>[number]
}

export interface TurnPlans {
  /** Resolved from the opening state; it is what telemetry records. */
  plan: EscalationPlan
  /** Adaptive: resolved as after one failure with the failure layer first; otherwise `plan`. The layer is only asked about once a task has failed. */
  failurePlan: EscalationPlan
  /** Shadow: what adaptive decides for the failure layer after a failure; otherwise undefined. */
  shadowFailureDecision: LayerDecision | undefined
  /** The plan as it stands now: `plan` until `reevaluate` runs. */
  live(): EscalationPlan
  /** Adaptive only meaningful: re-resolves with this many consecutive failures and keeps it as the live plan. */
  reevaluate(failures: number): EscalationPlan
}

const afterOneFailure = (state: RunState): RunState => ({ ...state, consecutiveFailures: Math.max(1, state.consecutiveFailures) })

export function resolveTurnPlans(options: TurnPlansOptions): TurnPlans {
  const { mode, runState, resolve } = options
  const layer = options.failureLayer ?? 'failure_match'
  const priority = [layer]
  const plan = resolve(mode, runState)
  let live = plan
  const failurePlan = mode === 'adaptive' && runState ? resolve(mode, afterOneFailure(runState), { priority }) : plan
  const shadowFailureDecision = mode === 'shadow' && runState
    ? (resolve('adaptive', afterOneFailure(runState), { priority }).policy as Record<string, LayerDecision>)[layer]
    : undefined
  return {
    plan,
    failurePlan,
    shadowFailureDecision,
    live: () => live,
    reevaluate: (failures) => {
      live = resolve(mode, runState ? { ...runState, consecutiveFailures: failures } : undefined)
      return live
    },
  }
}

// ---- fact seeding ----

export interface FactSeedOptions<F> {
  /** Every fact stored for the session. */
  facts: readonly F[]
  /** This turn's facts (lexical and model-read merged by the app). */
  current: readonly F[]
  text: (fact: F) => string
  /** Prior facts that may re-enter the belief pool (the app's tier rule). */
  isPriorEligible: (fact: F) => boolean
  /** This turn's facts the plan lets in; default: all. */
  keepCurrent?: (fact: F) => boolean
  /** Prior facts kept: the last `cap`. */
  cap: number
}

/**
 * The harness's `factExtractor`: the first call returns the prior eligible facts (not new) followed by this turn's (new); every later
 * call, one per task, returns this turn's only, so a multi-task turn does not repeat the prior beliefs.
 */
export function createFactSeeder<F>(options: FactSeedOptions<F>): (objective: string) => Array<{ statement: string; isNew?: boolean }> {
  const kept = options.keepCurrent ? options.current.filter(options.keepCurrent) : options.current
  const currentStatements = kept.map((f) => ({ statement: options.text(f), isNew: true }))
  let seeded = false
  return () => {
    if (seeded) return currentStatements
    seeded = true
    const prior = options.facts.filter(options.isPriorEligible).slice(-options.cap).map((f) => ({ statement: options.text(f) }))
    return [...prior, ...currentStatements]
  }
}

/** The earlier facts a change is held up against: the eligible ones, the last `cap`, each statement once. Computed by the caller once per run. */
export function reviewFactStatements<F>(facts: readonly F[], isEligible: (fact: F) => boolean, text: (fact: F) => string, cap: number): Array<{ statement: string }> {
  const seen = new Set<string>()
  return facts
    .filter(isEligible)
    .slice(-cap)
    .map((f) => ({ statement: text(f) }))
    .filter((f) => (seen.has(f.statement) ? false : (seen.add(f.statement), true)))
}

// ---- telemetry ----

/** Where a row goes. Called only with a row; the app's store may be unavailable, and the part never lets a sink's throw out. */
export type TelemetrySink = (row: LayerTelemetryRow, key: string) => void

export interface TurnTelemetryOptions {
  sink: TelemetrySink
  /** Layers whose `fired` means a finding was produced. Default: contradiction, reviewer_pass, recovery (verification is added when it failed). */
  changedLayers?: readonly string[]
  /** Clock, for tests. */
  now?: () => number
}

export interface MeasuredUse {
  layerUse: Record<string, { calls: number; tokens: number }>
  shadowFailureDecision?: LayerDecision
}

export interface TurnTelemetry {
  /** The row of one finished turn (and, under shadow, the shadow row). Never throws, never affects the turn. */
  recordTurn(runId: string, plan: EscalationPlan, activity: readonly LayerActivityEvent[], verification: VerificationResult | null, completed: boolean, measured?: MeasuredUse): void
  /** This turn's pushback against the PREVIOUS turn's outcome row; nothing before a first turn. */
  recordFeedback(correction: boolean): void
}

export function createTurnTelemetry(options: TurnTelemetryOptions): TurnTelemetry {
  const now = options.now ?? Date.now
  const changed = options.changedLayers ?? ['contradiction', 'reviewer_pass', 'recovery']
  let lastOutcomeRunId: string | undefined
  let seq = 0
  const put = (row: LayerTelemetryRow | undefined, key: string): void => {
    if (row === undefined) return
    try { options.sink(row, key) } catch { /* telemetry is observational only */ }
  }
  return {
    recordTurn(runId, plan, activity, verification, completed, measured) {
      try {
        const verificationFailed = verification?.has_critical_failure === true
        // The run id repeats every turn (it is the checkpoint key), so the row id is made unique per turn.
        const turnId = `${runId}:${now().toString(36)}${(seq++).toString(36)}`
        const row = buildLayerOutcomeRow({
          runId: turnId,
          mode: plan.mode,
          tier: plan.tier,
          activity,
          changedLayers: [...changed, ...(verificationFailed ? ['verification'] : [])],
          completed,
          ...(measured ? { layerUse: measured.layerUse } : {}),
        })
        if (row === undefined) return
        put(row, `layer_outcome:${turnId}`)
        lastOutcomeRunId = turnId
        if (plan.shadow !== undefined) {
          const observedByLayer = Object.fromEntries(Object.entries(measured?.layerUse ?? {}).map(([k, v]) => [k, v.calls]))
          const observedCalls = Object.values(observedByLayer).reduce((n, c) => n + c, 0)
          const shadowPolicy = measured?.shadowFailureDecision ? { ...plan.shadow.policy, failure_match: measured.shadowFailureDecision } : plan.shadow.policy
          put(buildShadowRow({
            runId: turnId,
            executed: plan.policy,
            executedTier: plan.tier,
            shadow: { policy: shadowPolicy, tier: plan.shadow.tier },
            layerCosts: LAYER_CALL_COST,
            observedCalls,
            observedByLayer,
            verificationFailed,
          }), `shadow_turn:${turnId}`)
        }
      } catch {
        // telemetry is observational only
      }
    },
    recordFeedback(correction) {
      if (lastOutcomeRunId !== undefined) put(buildFeedbackRow(lastOutcomeRunId, correction === true), `layer_outcome_feedback:${lastOutcomeRunId}`)
    },
  }
}

/** Counts the model use of each named layer's hook and passes the usage on: `usageFor('layer')` is the usage callback of that layer's hook. */
export function createLayerUse<U extends { inputTokens?: number; outputTokens?: number }>(onUsage: (usage: U) => void): {
  layerUse: Record<string, { calls: number; tokens: number }>
  usageFor: (layer: string) => (usage: U) => void
} {
  const layerUse: Record<string, { calls: number; tokens: number }> = {}
  return {
    layerUse,
    usageFor: (layer) => (usage) => {
      onUsage(usage)
      const e = (layerUse[layer] ??= { calls: 0, tokens: 0 })
      e.calls++
      e.tokens += (usage.inputTokens ?? 0) + (usage.outputTokens ?? 0)
    },
  }
}

// ---- task notes ----

/** Why the completion check judged each task not done, by task id, so a plan can remember it across turns; `onNotAccomplished` is the harness hook. */
export function createTaskNotes(): { notes: Record<string, string>; onNotAccomplished: (event: { taskId: string; reason: string }) => void } {
  const notes: Record<string, string> = {}
  return { notes, onNotAccomplished: (e) => { notes[e.taskId] = e.reason } }
}
