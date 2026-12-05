/**
 * AL8a of plans/adaptive_layer_selection_plan.html — routes the five semantic escalations
 * (contradiction, failure match, criterion coverage, change review, model-inferred facts) through
 * `resolveLayerPolicy`, and adopts `resolveTurnTier` so a T1 LITE turn skips them.
 *
 * Precedence, most to least authoritative:
 *  1. an explicit `AUDIT_*` env value (an operator choice is never silently changed);
 *  2. the policy's decision (adaptive mode only; static/shadow execute today's behaviour);
 *  3. today's default (ON).
 * A policy error at any point falls back to (3).
 */
import {
  resolveEscalationPlan as sharedResolveEscalationPlan,
  resolveOptInPlanFrom,
  optInLayerEnabled,
  escalationEnabled,
  escalationHookWired,
  harnessGatePolicy,
  decompositionReframeEnabled as sharedDecompositionReframeEnabled,
  injectionDetectionEnabled,
  decisionNote,
  explicitEnvOverride,
  turnPolicyBudget,
  SEMANTIC_ESCALATIONS,
  ESCALATION_ENV,
  type EscalationPlan,
  type SemanticEscalation,
} from '@buildaharness/runtime'
import { OPT_IN_LAYERS, type LayerPolicyMode, type OptInLayer, type PolicyBudget, type PolicyRules, type RunState, type TurnSignals } from '@buildaharness/harness'

import { experienceLearningEnabled } from './harness-bridge.js'
import { semanticCompactionEnabled } from './semantic-compaction.js'
import { memoryReviewerEnabled } from './memory-reviewer.js'
import { reviewerRevisionEnabled } from './reviewer-revision.js'
import { semanticHypothesesEnabled } from './semantic-hypotheses.js'
import { sourceReliabilityEnabled } from './source-reliability.js'
import { toTaskRiskLevel } from './task-mapping.js'
import type { TurnIntentClassification } from './turn-intent-classifier.js'

// The policy logic is the shared `layer_policy` part; this file is the app's side of it: which opt-in layers are switched on (the app's own
// flags) and the signals read off the app's classification.
export { optInLayerEnabled, escalationEnabled, escalationHookWired, harnessGatePolicy, injectionDetectionEnabled, decisionNote, explicitEnvOverride, turnPolicyBudget, SEMANTIC_ESCALATIONS, ESCALATION_ENV }
export type { EscalationPlan, SemanticEscalation }

/**
 * The opt-in layers (default OFF, one `AUDIT_*` flag each) the operator has switched on. Each flag is still read
 * where the layer runs; this only tells the policy which ones exist this turn so its record is true.
 */
export function enabledOptInLayers(env?: Record<string, string | undefined>): OptInLayer[] {
  const on: Record<OptInLayer, boolean> = {
    source_reliability: sourceReliabilityEnabled(env),
    semantic_hypotheses: semanticHypothesesEnabled(env),
    reviewer_revision: reviewerRevisionEnabled(env),
    experience_learning: experienceLearningEnabled(env),
    semantic_compaction: semanticCompactionEnabled(env),
    memory_reviewer: memoryReviewerEnabled(env),
  }
  return OPT_IN_LAYERS.filter((l) => on[l])
}

/**
 * The plan the opt-in layers are gated by, resolved once per turn right after classification — before the tool-less draft
 * and the harness run, which is where the earliest opt-in call sits. Their decisions depend only on which are enabled and on
 * the per-turn call budget (risk and posture), none of which needs the task graph, so the minimal signals here give the same
 * answer the harness's own plan would. `undefined` unless `adaptive`: static and shadow execute today's behaviour.
 */
export function resolveOptInPlan(mode: LayerPolicyMode, classification: TurnIntentClassification): EscalationPlan | undefined {
  if (mode !== 'adaptive') return undefined
  const signals: TurnSignals = {
    riskLevel: toTaskRiskLevel(classification.riskLevel),
    taskCount: 1,
    hasDurablePlan: false,
    consequentialTools: new Set(),
    needsGrounding: classification.needsGrounding,
    ambiguity: classification.ambiguity,
    userPosture: classification.userPosture,
    pushbackOnPriorTurn: classification.pushbackOnPriorTurn,
    statesConstraint: classification.statesConstraint,
    isTrivial: classification.isTrivial,
  }
  return resolveOptInPlanFrom(mode, signals, () => enabledOptInLayers())
}

/** Resolves the executed policy for a turn. Never throws; any failure => today's static behaviour. */
export function resolveEscalationPlan(
  mode: LayerPolicyMode,
  signals: TurnSignals,
  state: RunState | undefined,
  // AL10: `shadow` records what `adaptive` would decide, so both use the v1 rules; static never reads them.
  rules?: PolicyRules,
  budget?: PolicyBudget,
): EscalationPlan {
  return sharedResolveEscalationPlan(mode, signals, state, rules, budget, () => enabledOptInLayers())
}

/**
 * Decomposition reframe (`reframeTaskDescriptionWithLLM`). Precedence: explicit `AUDIT_DECOMPOSITION`
 * env > the policy's decision > today's ON. `cheap` has no LLM-free form => off (only `full` reframes).
 */
export function decompositionReframeEnabled(plan: EscalationPlan | undefined, env?: Record<string, string | undefined>): boolean {
  return sharedDecompositionReframeEnabled(plan, 'AUDIT_DECOMPOSITION', env)
}
