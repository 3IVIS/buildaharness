import type { WorldModel, BeliefDepGraph } from '../state/world-model.js'
import type { HypothesisSet } from '../state/hypothesis-set.js'
import type { TaskGraph } from '../state/task-graph.js'
import type { FailureDiagnostics } from '../state/failure-diagnostics.js'
import type { Diagnostics } from '../state/diagnostics.js'
import { normalise, assertNormalised, DimensionType } from '../normalise.js'
import { EXECUTION_RATIO_MIN_ATTEMPTS } from '../_core-generated.js'
import { computeSourceEntropy } from './generate-update-hypotheses.js'

function computeDepClassGapAnnotation(taskGraph: TaskGraph): string {
  const abstractLevels = new Set(taskGraph.tasks.map(t => t.abstraction_level))
  if (abstractLevels.size <= 1) return ''
  const levels = [...abstractLevels].sort((a, b) => a - b)
  const gaps = []
  for (let i = 1; i < levels.length; i++) {
    if (levels[i] - levels[i - 1] > 1) gaps.push(`gap between level ${levels[i - 1]} and ${levels[i]}`)
  }
  return gaps.length > 0 ? `Abstraction class gaps detected: ${gaps.join(', ')}` : ''
}

export function updateDiagnostics(
  worldModel: WorldModel,
  hypothesisSet: HypothesisSet,
  taskGraph: TaskGraph,
  failureDiagnostics: FailureDiagnostics,
  depGraph: BeliefDepGraph,
  diagnostics: Diagnostics,
): void {
  // belief_health
  const staleValues = Object.values(worldModel.stale_flags)
  const beliefCountForStaleness = Math.max(1, worldModel.beliefs.length)
  const staleFlagRatio = staleValues.filter(Boolean).length / beliefCountForStaleness
  const freshness = normalise(1 - staleFlagRatio, DimensionType.ratio)
  assertNormalised(freshness, 'belief_health.freshness')

  const contradictionDensity = worldModel.beliefs.length > 0
    ? Math.min(1, worldModel.contradictions.length / worldModel.beliefs.length)
    : 0
  const consistency = normalise(1 - contradictionDensity, DimensionType.ratio)
  assertNormalised(consistency, 'belief_health.consistency')

  const reliabilityWeight: Record<string, number> = { HIGH: 1.0, MEDIUM: 0.5, LOW: 0.0 }
  const meanSupport = worldModel.beliefs.length > 0
    ? worldModel.beliefs.reduce((acc, b) => acc + (reliabilityWeight[b.reliability ?? 'MEDIUM'] ?? 0.5), 0) / worldModel.beliefs.length
    : 1.0
  const support = normalise(meanSupport, DimensionType.ratio)
  assertNormalised(support, 'belief_health.support')

  diagnostics.belief_health = { freshness, consistency, support }

  // coverage_health
  const symptomCoverage = normalise(
    hypothesisSet.active.length > 0
      ? Math.min(1, hypothesisSet.active.length / Math.max(worldModel.observations.length, 1))
      : 0,
    DimensionType.ratio,
  )
  assertNormalised(symptomCoverage, 'coverage_health.symptom_coverage')

  const explanationCoverage = normalise(computeSourceEntropy(hypothesisSet), DimensionType.ratio)
  assertNormalised(explanationCoverage, 'coverage_health.explanation_coverage')

  diagnostics.coverage_health = { symptom_coverage: symptomCoverage, explanation_coverage: explanationCoverage }

  // verification_health
  // strength: from dep graph (inverted unverified edge ratio)
  const strength = normalise(1 - depGraph.unverified_edge_ratio, DimensionType.ratio)
  assertNormalised(strength, 'verification_health.strength')

  // feasibility: based on tool/evidence adequacy + abstraction_fit. The keyword-based granularity
  // estimate behind abstraction_fit is gone (it was off by default and read neutral), so the third
  // component is the neutral 1.0 it always was.
  const abstractionFit = 1.0

  const toolAdequacy = normalise(
    Object.keys(worldModel.completeness_flags).length > 0 ? 0.8 : 0.6,
    DimensionType.ratio,
  )
  const evidenceAdequacy = normalise(
    worldModel.observations.length > 0 ? 0.8 : 0.4,
    DimensionType.ratio,
  )
  const feasibility = normalise(
    { components: [toolAdequacy, evidenceAdequacy, abstractionFit], weights: [1, 1, 0.3] },
    DimensionType.composite,
  )
  assertNormalised(feasibility, 'verification_health.feasibility')

  diagnostics.verification_health = { strength, feasibility }

  // execution_health
  const totalTasks = taskGraph.tasks.length
  const completedTasks = taskGraph.tasks.filter(t => t.status === 'COMPLETE').length
  const failedTasks = taskGraph.tasks.filter(t => t.status === 'FAILED').length
  const attemptedTasks = completedTasks + failedTasks

  // progress_rate: success rate of tasks *attempted* so far, not completed/total-in-graph —
  // matches Python's diagnostics.py: `completed / max(1, total)` where `total` is
  // `len(execution_journal)` (tasks actually attempted), not the whole task graph. Dividing
  // by totalTasks instead (a prior bug here) made progress_rate start artificially low on any
  // multi-task graph the moment a single task completed (e.g. 1/6), which could trip Tier 2's
  // BLOCKED and — since action_gate then refuses every further task — deadlock permanently,
  // since the only way to raise the ratio is to complete more tasks. 1.0 until anything has
  // been attempted (matches Python: only updates once the journal is non-empty).
  //
  // Below EXECUTION_RATIO_MIN_ATTEMPTS attempted tasks the ratio stays neutral (1.0): with a denominator
  // of 1 — every ordinary single-task turn — one failed attempt reads 0/1 = 0, past CRITICAL_THRESHOLD,
  // so Tier 2 DENYs and the gate blocks before the recovery ladder can retry once. The trend is carried
  // by failure_recurrence and the stall rule (cannotMakeProgress) until there is a real sample.
  const progressRate = normalise(
    attemptedTasks >= EXECUTION_RATIO_MIN_ATTEMPTS ? completedTasks / attemptedTasks : 1.0,
    DimensionType.ratio,
  )
  assertNormalised(progressRate, 'execution_health.progress_rate')

  // failure_recurrence: 0=healthy (no failures), 1=max failures — inverted in resolveControlState
  const failureRecurrence = normalise(
    Math.min(1, failureDiagnostics.failure_history.length / 10),
    DimensionType.ratio,
  )
  assertNormalised(failureRecurrence, 'execution_health.failure_recurrence')

  // oscillation_score: 0=healthy (no failed tasks), 1=max — inverted in resolveControlState
  // Same minimum sample as progress_rate: 1 failed task of 1 is not an oscillation.
  const oscillationScore = normalise(totalTasks > 0 && attemptedTasks >= EXECUTION_RATIO_MIN_ATTEMPTS ? failedTasks / totalTasks : 0, DimensionType.ratio)
  assertNormalised(oscillationScore, 'execution_health.oscillation_score')

  diagnostics.execution_health = { progress_rate: progressRate, failure_recurrence: failureRecurrence, oscillation_score: oscillationScore }

  // The curated library has no substring matcher any more: a semantic matcher the host wires (see
  // harness-runtime.ts's semanticFailureMatcher) is the only thing that sets matched_pattern, after this reset.
  failureDiagnostics.matched_pattern = null

  // dep_class_gap_annotation: advisory string only — never a numeric input to any tier
  diagnostics.dep_class_gap_annotation = computeDepClassGapAnnotation(taskGraph)
}
