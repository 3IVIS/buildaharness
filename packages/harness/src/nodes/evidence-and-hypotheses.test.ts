// Evidence storage, reliability capping and what a hypothesis pass produces.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { WorldModel } from '../state/world-model.js'
import { EvidenceStore, type Evidence } from '../state/evidence-store.js'
import { HypothesisSet, type Hypothesis } from '../state/hypothesis-set.js'
import { Diagnostics } from '../state/diagnostics.js'
import { FailureDiagnostics, FailureModeLibrary, DEFAULT_FAILURE_MODE_ENTRIES } from '../state/failure-diagnostics.js'
import { MemoryState } from '../state/memory-state.js'
import { applyToolReliability } from './apply-tool-reliability.js'
import { generateUpdateHypotheses, computeSourceEntropy } from './generate-update-hypotheses.js'

// The failure-mode word match is a lexical check, off by default.
let savedLexicalMode: string | undefined
beforeAll(() => {
  savedLexicalMode = process.env.HARNESS_LEXICAL_MODE
  process.env.HARNESS_LEXICAL_MODE = 'enabled'
})
afterAll(() => {
  if (savedLexicalMode === undefined) delete process.env.HARNESS_LEXICAL_MODE
  else process.env.HARNESS_LEXICAL_MODE = savedLexicalMode
})

const evidence = (id: string, obs: string, over: Partial<Evidence> = {}): Evidence => ({
  id, obs, reliability: 'HIGH', source: 'test_tool', evidence_type: 'OBSERVATION', freshness: '2026-01-01T00:00:00Z', ...over,
})

const hypothesis = (id: string, confidence: number): Hypothesis => ({
  id, explanation: `hyp ${id}`, confidence, predicted_observations: [], discriminating_evidence: [],
  generation_sources: ['symptom_inference'], diversity_score: 0,
})

describe('EvidenceStore checkpoint round trip', () => {
  it('keeps observations, reliability envelopes and the tool availability manifest', () => {
    const store = new EvidenceStore()
    store.addObservation(evidence('special', 'special obs', { source: 'mypy', freshness: '2026-06-01T12:00:00Z' }))
    store.tool_reliability_envelopes['grep'] = { tool: 'grep', max_observation_reliability: 'HIGH', max_conclusion_reliability: 'LOW' }
    store.tool_availability_manifest['mypy'] = { available: true, fallback_tool: null }

    const restored = EvidenceStore.fromJSON(JSON.parse(JSON.stringify(store.toJSON())))

    expect(restored.observations).toEqual(store.observations)
    expect(restored.tool_reliability_envelopes['grep'].max_conclusion_reliability).toBe('LOW')
    expect(restored.isToolAvailable('mypy')).toBe(true)
    expect(restored.isToolAvailable('unregistered')).toBe(false)
  })
})

describe('applyToolReliability', () => {
  const store = new EvidenceStore({
    tool_reliability_envelopes: { grep: { tool: 'grep', max_observation_reliability: 'HIGH', max_conclusion_reliability: 'LOW' } },
  })

  it('caps an INFERENCE as well as an OBSERVATION and leaves the other fields alone', () => {
    const capped = applyToolReliability(
      evidence('e1', 'found pattern X', { source: 'grep', evidence_type: 'INFERENCE' }), store, new Diagnostics(),
    )
    expect(capped.reliability).toBe('LOW')
    expect(capped.obs).toBe('found pattern X')
    expect(capped.evidence_type).toBe('INFERENCE')
  })

  it('leaves evidence from a tool with no envelope at its own reliability', () => {
    expect(applyToolReliability(evidence('e2', 'y', { source: 'other' }), store, new Diagnostics()).reliability).toBe('HIGH')
  })
})

describe('generateUpdateHypotheses — seeds', () => {
  function worldWithData(): WorldModel {
    const wm = new WorldModel()
    wm.observations.push({ id: 'obs-1', content: 'error found in module X', source: 'linter', recorded_at: '' })
    wm.addBelief({ id: 'b-1', statement: 'module X has a syntax error', confidence: 0.8, derived_from: ['obs-1'], recorded_at: '' })
    return wm
  }

  function generate(opts: { store?: EvidenceStore; hs?: HypothesisSet; wm?: WorldModel; memory?: MemoryState } = {}): HypothesisSet {
    const hs = opts.hs ?? new HypothesisSet()
    generateUpdateHypotheses(
      opts.wm ?? worldWithData(),
      opts.store ?? new EvidenceStore(),
      hs,
      new FailureDiagnostics({ failure_mode_library: new FailureModeLibrary(DEFAULT_FAILURE_MODE_ENTRIES) }),
      opts.memory ?? new MemoryState(),
    )
    return hs
  }

  it('names the seeds after what they came from, with a fixed confidence per source', () => {
    const hs = generate({ store: new EvidenceStore({ observations: [evidence('ev1', 'error in module X')] }) })
    const bySource = Object.fromEntries(hs.active.map((h) => [h.generation_sources[0], [h.id, h.confidence]]))
    expect(bySource).toEqual({
      symptom_inference: ['symp_ev1', 0.4],
      counterfactual: ['counter_b-1', 0.35],
      failure_mode_library: ['fml_unknown', 0.2],
      analogy: ['analogy_default', 0.2],
    })
  })

  it('one pass with four equally filled sources reaches diversity 1.0 and stamps it on every hypothesis', () => {
    const hs = generate()
    expect(hs.active).toHaveLength(4)
    expect(computeSourceEntropy(hs)).toBeCloseTo(1.0)
    for (const h of hs.active) expect(h.diversity_score).toBeCloseTo(1.0)
  })

  it('a library match seeds a hypothesis named after the matched entry', () => {
    const hs = generate({ store: new EvidenceStore({ observations: [evidence('ev1', 'the tool unavailable error again')] }) })
    const fml = hs.active.find((h) => h.generation_sources.includes('failure_mode_library'))!
    expect(fml.id).toBe('fml_tool-unavailable-cascade')
    expect(fml.explanation).toContain('TOOL_UNAVAILABLE_CASCADE')
  })

  it('a contradiction that names a hypothesis eliminates it', () => {
    const wm = worldWithData()
    wm.contradictions.push({ id: 'c1', type: 'pairwise', severity: 'LOW', scope: 'local', description: 'conflicts with h-target', involved_belief_ids: [] })
    const hs = generate({ wm, hs: new HypothesisSet({ active: [hypothesis('h-target', 0.6)] }) })
    expect(hs.active.map((h) => h.id)).not.toContain('h-target')
    expect(hs.eliminated.map((h) => h.id)).toContain('h-target')
  })

  it('pruning an over-full set keeps the five most confident and records the rest as pruned regions', () => {
    const memory = new MemoryState()
    const seeded = Array.from({ length: 12 }, (_, i) => hypothesis(`h-${i}`, 0.5 + i / 100))
    const hs = generate({ hs: new HypothesisSet({ active: seeded }), memory })
    expect(hs.active.map((h) => h.id)).toEqual(['h-11', 'h-10', 'h-9', 'h-8', 'h-7'])
    expect(memory.compression_risk.pruned_regions.map((r) => r.id)).toContain('hypothesis_h-0')
    expect(memory.compression_risk.pruned_regions.every((r) => r.id.startsWith('hypothesis_'))).toBe(true)
  })

  it('keeps ten eliminated hypotheses by default', () => {
    const hs = new HypothesisSet()
    for (let i = 0; i < 25; i++) hs.eliminate(hypothesis(`h-${i}`, 0))
    expect(hs.eliminated.map((h) => h.id)).toEqual(Array.from({ length: 10 }, (_, i) => `h-${i + 15}`))
  })

  it('the seeded library has exactly the four curated entries and no class priors', () => {
    const library = new FailureModeLibrary(DEFAULT_FAILURE_MODE_ENTRIES)
    expect(library.getEntries().map((e) => e.id).sort()).toEqual(
      ['circular-dependency', 'scope-creep', 'stale-belief-reliance', 'tool-unavailable-cascade'],
    )
    expect(library.class_priors).toEqual({})
  })
})
