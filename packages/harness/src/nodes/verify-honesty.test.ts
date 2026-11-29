// Ported from adapter/tests/test_harness_verification.py and test_harness_c2.py: the parts of verify() not already
// asserted in nodes-p10/nodes-c2 — a layer never reports a PASS it did not check, and the generated tables are complete.
import { describe, it, expect } from 'vitest'
import { verify, LAYER_TIER, type VerificationLayer } from './verify.js'
import { WorldModel, type Contradiction } from '../state/world-model.js'
import { EvidenceStore } from '../state/evidence-store.js'
import { DIMENSION_RECOVERY, RECOVERY_CLASSIFICATION_TABLE } from '../_core-generated.js'

const LAYERS: VerificationLayer[] = [
  'syntax', 'unit', 'integration', 'consistency', 'requirements', 'assumptions', 'goal_correctness',
  'evidence_sufficiency', 'output_contract_partial',
]

function evidence(): EvidenceStore {
  const store = new EvidenceStore()
  for (const id of ['e1', 'e2']) {
    store.observations.push({ id, obs: id, reliability: 'HIGH', source: 's', evidence_type: 'OBSERVATION', freshness: new Date().toISOString() })
  }
  return store
}

const worldWith = (severity: Contradiction['severity']) => new WorldModel({
  contradictions: [{ id: 'c1', type: 'pairwise', severity, scope: 'local', description: 'x', involved_belief_ids: [] }],
} as ConstructorParameters<typeof WorldModel>[0])

const run = (result: unknown, worldModel: WorldModel | null = new WorldModel(), criteria: string[] = [], assumptions: string[] = []) =>
  verify(result, criteria, assumptions, null, 'LOW', evidence(), worldModel)

const layer = (r: ReturnType<typeof verify>, name: VerificationLayer) => r.layer_results.find((l) => l.layer === name)!

describe('verification layer tables', () => {
  it('every layer has a tier, and the tiers are the three known ones', () => {
    expect(Object.keys(LAYER_TIER).sort()).toEqual([...LAYERS].sort())
    for (const tier of Object.values(LAYER_TIER)) expect(['mechanical', 'environmental', 'model']).toContain(tier)
  })

  it('every recovery-table action is a recovery action class or a terminal one', () => {
    const valid = new Set([...Object.values(DIMENSION_RECOVERY), 'escalate', 'escalation_halt', 'replan'])
    for (const entry of Object.values(RECOVERY_CLASSIFICATION_TABLE)) expect(valid).toContain(entry.action)
  })
})

describe('verify() does not claim what it did not check', () => {
  it('syntax: SKIPPED for a result it cannot lint, FAIL for no result', () => {
    expect(layer(run({ ok: true }), 'syntax').status).toBe('SKIPPED')
    expect(layer(run(null), 'syntax').status).toBe('FAIL')
  })

  it('consistency: SKIPPED without a world model, PASS with only a LOW contradiction', () => {
    expect(layer(run({ ok: true }, null), 'consistency').status).toBe('SKIPPED')
    expect(layer(run({ ok: true }, worldWith('LOW')), 'consistency').status).toBe('PASS')
    expect(layer(run({ ok: true }, worldWith('SYSTEM_BREAKING')), 'consistency').status).toBe('FAIL')
  })

  it('says that criteria and goal correctness need model-tier judgment', () => {
    const r = run({ ok: true }, new WorldModel(), ['done'], ['stable'])
    expect(layer(r, 'requirements')).toMatchObject({ status: 'SKIPPED', detail: expect.stringContaining('model-tier') })
    expect(layer(r, 'goal_correctness')).toMatchObject({ status: 'SKIPPED', detail: expect.stringContaining('model-tier') })
    expect(layer(r, 'assumptions').status).toBe('SKIPPED')
  })

  it('with nothing failing there are no critical failure tiers', () => {
    const r = run({ ok: true })
    expect(r.has_critical_failure).toBe(false)
    expect(r.critical_failure_tiers).toEqual([])
  })
})
