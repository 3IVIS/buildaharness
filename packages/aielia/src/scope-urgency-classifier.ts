import { classifyScopeUrgency, FAIL_SAFE_CLASSIFICATION } from '@buildaharness/runtime'
import type { ScopeRelation, Urgency, ScopeUrgencyClassification, ScopeUrgencyContext } from '@buildaharness/runtime'

// Phase 4 of plans/hierarchical_goal_tree_and_steering_plan.html: R4's scope x urgency classifier. The classifier, its prompt,
// the SAME_TASK collapse to IMMEDIATE and the fail-safe default (INV-41) are the shared part
// (`packages/runtime/src/parts/scope-urgency.ts`, part `goal_tree`); its result is what `reconcileSteering` takes as parameters
// (goal-graph-reconcile.ts). Nothing of the app's is left here but the names.

export type { ScopeRelation, Urgency, ScopeUrgencyClassification, ScopeUrgencyContext }
export { classifyScopeUrgency, FAIL_SAFE_CLASSIFICATION }
