/*
 * Routes the semantic escalations of a harness turn (contradiction, failure match, criterion coverage, change review, model-inferred
 * facts), the decomposition reframe, the opt-in layers and the injection check through the harness's layer policy.
 *
 * Precedence, most to least authoritative:
 *  1. an explicit environment value for the layer (an operator choice is never silently changed);
 *  2. the policy's decision (adaptive mode only; static and shadow execute today's behaviour);
 *  3. the default (on).
 * A policy error at any point falls back to (3). A plan can only restrict: it never switches a disabled layer on.
 */
import {
  resolveModedLayerPolicy,
  computeTurnCallBudget,
  ADAPTIVE_RULES_V1,
  toPolicyBudget,
  staticLayerPolicy,
  OPT_IN_LAYERS,
  type EscalationLayer,
  type LayerDecision,
  type LayerPolicy,
  type LayerPolicyMode,
  type OptInLayer,
  type PolicyBudget,
  type PolicyRules,
  type RunState,
  type TurnSignals,
  type TurnTier,
} from '@buildaharness/harness'

type Env = Record<string, string | undefined>

/** The layers a plan covers beyond the floor, with the environment variable that switches each on or off. */
export const SEMANTIC_ESCALATIONS = [
  'semantic_contradiction', 'failure_match', 'criterion_coverage', 'change_review', 'model_inferred_facts',
] as const satisfies readonly EscalationLayer[]
export type SemanticEscalation = (typeof SEMANTIC_ESCALATIONS)[number]

export const ESCALATION_ENV: Readonly<Record<SemanticEscalation, string>> = {
  semantic_contradiction: 'AUDIT_SEMANTIC_CONTRADICTION',
  failure_match: 'AUDIT_SEMANTIC_FAILURE_MATCH',
  criterion_coverage: 'AUDIT_SEMANTIC_CRITERION_COVERAGE',
  change_review: 'AUDIT_SEMANTIC_CHANGE_REVIEW',
  model_inferred_facts: 'AUDIT_MODEL_INFERRED_FACTS',
}

/** The policy of a turn and, under shadow, what adaptive would have decided. */
export interface EscalationPlan {
  mode: LayerPolicyMode
  tier: TurnTier
  /** The policy that executes (static under static/shadow). */
  policy: LayerPolicy
  /** Under shadow only: what adaptive would have decided. Recorded, never acted on. */
  shadow?: { policy: LayerPolicy; tier: TurnTier }
}

/** `true`/`false` when the operator set the variable explicitly; `undefined` when unset or empty. */
export function explicitEnvOverride(varName: string, env?: Env): boolean | undefined {
  const source = env ?? (typeof process !== 'undefined' ? process.env : {})
  const raw = String(source[varName] ?? '').trim().toLowerCase()
  if (raw === '') return undefined
  return !['0', 'false', 'off', 'no', 'disabled'].includes(raw)
}

/**
 * Whether an opt-in layer runs this turn. Restrict-only: the layer's own flag must be on (`flagOn`) AND the plan must not have switched it
 * `off` (budget exhausted). With no plan, a decision the plan lacks, or a plan that throws, the flag alone decides.
 */
export function optInLayerEnabled(layer: OptInLayer, flagOn: boolean, plan: EscalationPlan | undefined): boolean {
  if (!flagOn) return false
  try {
    return plan?.policy[layer]?.decision !== 'off'
  } catch {
    return true
  }
}

/** The per-turn model-call budget view for a turn's signals (risk- and posture-scaled). Static mode ignores it. */
export function turnPolicyBudget(signals: TurnSignals): PolicyBudget {
  try {
    return toPolicyBudget(computeTurnCallBudget({ riskLevel: signals.riskLevel, userPosture: signals.userPosture }))
  } catch {
    return { remainingCalls: null }
  }
}

/** Resolves the executed policy for a turn. Never throws; any failure gives the static behaviour. `enabledOptIn` is what the app has switched on. */
export function resolveEscalationPlan(
  mode: LayerPolicyMode,
  signals: TurnSignals,
  state: RunState | undefined,
  rules: PolicyRules | undefined,
  budget: PolicyBudget | undefined,
  enabledOptIn: () => OptInLayer[],
): EscalationPlan {
  const useRules = rules ?? (mode === 'static' ? {} : ADAPTIVE_RULES_V1)
  const useBudget = budget ?? { remainingCalls: null }
  try {
    const moded = resolveModedLayerPolicy(mode, signals, state, useBudget, useRules, enabledOptIn())
    let policy = moded.executed
    if (mode === 'adaptive' && moded.executedTier === 'T1') {
      // T1 LITE: escalations off, floor layers untouched.
      policy = { ...policy }
      for (const layer of SEMANTIC_ESCALATIONS) {
        policy[layer] = { decision: 'off', trigger: 'tier_t1', reason: 'T1 LITE turn: routine, floor layers only' }
      }
      // The enabled opt-in layers are extras too. Semantic compaction is left as it is: it runs before any signal exists and reads only
      // its flag, so recording it `off` here would not be true.
      for (const layer of OPT_IN_LAYERS) {
        if (layer === 'semantic_compaction' || policy[layer]?.decision === 'off') continue
        policy[layer] = { decision: 'off', trigger: 'tier_t1', reason: 'T1 LITE turn: routine, floor layers only' }
      }
    }
    return { mode: moded.mode, tier: moded.executedTier, policy, shadow: moded.shadow }
  } catch {
    return { mode: 'static', tier: 'T2', policy: staticLayerPolicy(enabledOptIn()) }
  }
}

/**
 * The plan the opt-in layers are gated by, resolved once per turn right after classification from the minimal signals the app read off its
 * classification. `undefined` unless `adaptive`: static and shadow execute today's behaviour.
 */
export function resolveOptInPlanFrom(mode: LayerPolicyMode, signals: TurnSignals, enabledOptIn: () => OptInLayer[]): EscalationPlan | undefined {
  if (mode !== 'adaptive') return undefined
  return resolveEscalationPlan(mode, signals, undefined, undefined, turnPolicyBudget(signals), enabledOptIn)
}

/** Whether a layer's semantic (model) form runs this turn. An explicit environment value wins; a missing or broken plan keeps the default (on). */
export function escalationEnabled(layer: SemanticEscalation, plan: EscalationPlan | undefined, env?: Env): boolean {
  const override = explicitEnvOverride(ESCALATION_ENV[layer], env)
  if (override !== undefined) return override
  try {
    const d: LayerDecision | undefined = plan?.policy[layer]
    return d === undefined ? true : d.decision === 'full'
  } catch {
    return true
  }
}

/** Whether a semantic escalation hook is supplied to the harness at all: unless the operator's explicit value switches it off. The plan is consulted per call. */
export function escalationHookWired(layer: SemanticEscalation, env?: Env): boolean {
  return explicitEnvOverride(ESCALATION_ENV[layer], env) !== false
}

/** The policy the harness runtime's ad hoc gates read: only an executed `adaptive` policy differs from the default. */
export function harnessGatePolicy(plan: EscalationPlan | undefined): LayerPolicy | undefined {
  return plan !== undefined && plan.mode === 'adaptive' ? plan.policy : undefined
}

/** The decomposition reframe: an explicit value for `envVar` wins, then the policy's decision, then on. Only `full` reframes. */
export function decompositionReframeEnabled(plan: EscalationPlan | undefined, envVar: string, env?: Env): boolean {
  const override = explicitEnvOverride(envVar, env)
  if (override !== undefined) return override
  try {
    const d = plan?.policy.decomposition_reframe
    return d === undefined ? true : d.decision === 'full'
  } catch {
    return true
  }
}

/**
 * The model's injection check on fetched content. Skippable ONLY on a non-linguistic proof of safety: no untrusted content in context, or
 * no tool-capable next step. Anything the policy says short of `full` without such a proof is overridden back to on, so a hand-built plan
 * cannot bypass it.
 */
export function injectionDetectionEnabled(plan: EscalationPlan | undefined, proof: { untrustedContentInContext: boolean; toolCapableNextStep: boolean }): boolean {
  try {
    const d = plan?.policy.injection_detection
    if (d === undefined || d.decision === 'full') return true
    return proof.untrustedContentInContext === false || proof.toolCapableNextStep === false ? false : true
  } catch {
    return true
  }
}

/** One-line reason a layer's decision is worth surfacing (escalated or skipped with a reason), or `undefined` when routine. */
export function decisionNote(event: { decision?: string; trigger?: string }): string | undefined {
  if (event.trigger === undefined || event.trigger === 'static') return undefined
  return `${event.decision ?? 'decided'}: ${event.trigger}`
}
