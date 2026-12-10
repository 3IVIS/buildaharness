import type { WorldModel, Contradiction, Belief, BeliefDepGraph, EnvironmentChange } from '../state/world-model.js'
import type { EvidenceStore } from '../state/evidence-store.js'
import type { HypothesisSet } from '../state/hypothesis-set.js'

export type Severity = 'LOW' | 'MEDIUM' | 'HIGH' | 'SYSTEM_BREAKING'

let uidCounter = 0
function makeId(): string {
  uidCounter += 1
  return `c-${Date.now().toString(36)}-${uidCounter}`
}

/**
 * Matches detect_temporal_contradictions(): a belief invalidated by an environment
 * change to one of its derivation sources. MEDIUM when the change is recent (after
 * the belief was recorded); HIGH when the change pre-dates the belief (the belief was
 * formed after the world had already changed).
 */
function detectTemporalContradictions(beliefs: Belief[], environmentChangeLog: EnvironmentChange[]): Contradiction[] {
  const results: Contradiction[] = []
  for (const belief of beliefs) {
    const beliefSources = new Set([...belief.derived_from, ...(belief.supporting_evidence ?? [])])
    const beliefTs = new Date(belief.recorded_at).getTime()

    for (const change of environmentChangeLog) {
      if (!change.affected_paths.some(p => beliefSources.has(p))) continue
      const changeTs = new Date(change.timestamp).getTime()
      if (Number.isNaN(changeTs)) continue

      const severity: Severity = changeTs > beliefTs ? 'MEDIUM' : 'HIGH'
      results.push({
        id: makeId(),
        type: 'temporal',
        severity,
        scope: 'local',
        description: `Temporal contradiction: belief "${belief.id}" invalidated by change "${change.id}"`,
        involved_belief_ids: [belief.id],
      })
    }
  }
  return results
}

// ── resolution policy ─────────────────────────────────────────────────────────

function hasAppliedContradiction(belief: Belief, contradictionId: string): boolean {
  return (belief.applied_contradiction_ids ?? []).includes(contradictionId)
}

function markApplied(belief: Belief, contradictionId: string): void {
  belief.applied_contradiction_ids = [...(belief.applied_contradiction_ids ?? []), contradictionId]
  belief.pending_sweep = true
}

/** Matches _resolve_low(): reduce involved belief confidence by 10%. */
function resolveLow(c: Contradiction, worldModel: WorldModel): void {
  for (const belief of worldModel.beliefs) {
    if (!c.involved_belief_ids.includes(belief.id)) continue
    if (hasAppliedContradiction(belief, c.id)) continue
    belief.confidence = Math.max(0, belief.confidence * 0.9)
    markApplied(belief, c.id)
  }
}

/** Matches _resolve_medium(): reduce confidence by 25% and queue downstream propagation. */
function resolveMedium(c: Contradiction, worldModel: WorldModel, beliefDepGraph?: BeliefDepGraph): void {
  for (const belief of worldModel.beliefs) {
    if (!c.involved_belief_ids.includes(belief.id)) continue
    if (hasAppliedContradiction(belief, c.id)) continue
    belief.confidence = Math.max(0, belief.confidence * 0.75)
    markApplied(belief, c.id)
    if (beliefDepGraph && !beliefDepGraph.propagation_queue.some(t => t.source_belief_id === belief.id)) {
      beliefDepGraph.propagation_queue.push({ source_belief_id: belief.id, target_belief_id: belief.id })
    }
  }
}

/** Matches _resolve_high(): add involved beliefs to the invalidation frontier. */
function resolveHigh(c: Contradiction, worldModel: WorldModel, beliefDepGraph?: BeliefDepGraph): void {
  for (const belief of worldModel.beliefs) {
    if (!c.involved_belief_ids.includes(belief.id)) continue
    if (hasAppliedContradiction(belief, c.id)) continue
    markApplied(belief, c.id)
    if (beliefDepGraph && !beliefDepGraph.invalidation_frontier.includes(belief.id)) {
      beliefDepGraph.invalidation_frontier.push(belief.id)
    }
  }
}

/** Matches _resolve_system_breaking(): ensure presence in contradictions[] and mark global scope. */
function resolveSystemBreaking(c: Contradiction, worldModel: WorldModel): void {
  if (!worldModel.contradictions.some(existing => existing.id === c.id)) {
    worldModel.contradictions.push(c)
  }
  const stored = worldModel.contradictions.find(existing => existing.id === c.id)
  if (stored) stored.scope = 'global'
}

/**
 * Matches apply_resolution_policy(): routes a contradiction to its severity-tier
 * handler. Idempotent per (belief, contradiction id) pair via applied_contradiction_ids.
 */
function applyResolutionPolicy(c: Contradiction, worldModel: WorldModel, beliefDepGraph?: BeliefDepGraph): void {
  if (c.severity === 'LOW') resolveLow(c, worldModel)
  else if (c.severity === 'MEDIUM') resolveMedium(c, worldModel, beliefDepGraph)
  else if (c.severity === 'HIGH') resolveHigh(c, worldModel, beliefDepGraph)
  else if (c.severity === 'SYSTEM_BREAKING') resolveSystemBreaking(c, worldModel)
}

function contradictionKey(c: Contradiction): string {
  return `${c.type}|${[...c.involved_belief_ids].sort().join(',')}|${c.type === 'temporal' ? c.description : ''}`
}

/**
 * Detects contradictions that need no reading of free text — a belief whose derivation source
 * was changed in the environment (temporal) — stores each, and applies the resolution policy. Word-based
 * (negation-pair, granularity) detection is gone; semantic conflicts arrive through
 * recordExternalContradiction(). Never raises — SYSTEM_BREAKING contradictions
 * flow into world_model.contradictions[] the same way LOW ones do; Control State's
 * Tier 1 is what actually reacts to them.
 */
export function detectContradictions(
  worldModel: WorldModel,
  /** Ignored: kept so existing callers compile (the detectors that read these are gone). */
  _evidenceStore?: EvidenceStore,
  _hypothesisSet?: HypothesisSet,
  _abstractionContext?: unknown,
  beliefDepGraph?: BeliefDepGraph,
): void {
  const beliefs = worldModel.beliefs
  const envLog = worldModel.environment_change_log

  let all: Contradiction[] = [
    ...detectTemporalContradictions(beliefs, envLog),
  ]

  // The runtime calls this every iteration over the same belief set, and every detection mints a
  // fresh id — without this, an already-recorded conflict was re-pushed each pass and (because the
  // resolution policy is idempotent per contradiction id, not per conflict) its beliefs' confidence
  // decayed again every iteration.
  const known = new Set(worldModel.contradictions.map(contradictionKey))
  all = all.filter((c) => {
    const key = contradictionKey(c)
    if (known.has(key)) return false
    known.add(key)
    return true
  })

  for (const c of all) {
    worldModel.contradictions.push(c)
    applyResolutionPolicy(c, worldModel, beliefDepGraph)
  }
}

export interface ExternalContradictionInput {
  beliefIds: string[]
  description: string
  severity?: Severity
}

/**
 * Records a contradiction found by an external (e.g. LLM-based semantic) check — the only source of pairwise
 * contradictions now. Goes through the push + apply_resolution_policy pipeline
 * (confidence decay, invalidation frontier, SYSTEM_BREAKING handling). Skips a group already
 * recorded (same involved_belief_ids, order-independent) so re-checking a belief set that
 * hasn't changed doesn't double-apply confidence decay for the same underlying conflict.
 */
export function recordExternalContradiction(
  worldModel: WorldModel,
  input: ExternalContradictionInput,
  beliefDepGraph?: BeliefDepGraph,
): Contradiction | null {
  const key = [...input.beliefIds].sort().join('|')
  const alreadyRecorded = worldModel.contradictions.some(
    c => [...c.involved_belief_ids].sort().join('|') === key,
  )
  if (alreadyRecorded) return null

  const contradiction: Contradiction = {
    id: makeId(),
    type: 'pairwise',
    severity: input.severity ?? 'MEDIUM',
    scope: 'local',
    description: input.description,
    involved_belief_ids: input.beliefIds,
  }
  worldModel.contradictions.push(contradiction)
  applyResolutionPolicy(contradiction, worldModel, beliefDepGraph)
  return contradiction
}
