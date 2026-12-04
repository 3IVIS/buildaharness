import { describe, it, expect } from 'vitest'
import { validateSuggestionWith, type ValidatorPorts, type ValidatorSurface } from './proposal-validator'
import { suggestionFromJSON } from './proposal-record'

const flag: ValidatorSurface & { id: string } = { id: 'layer:x', valueSchema: { kind: 'boolean' } }
const file: ValidatorSurface & { id: string } = { id: 'file:k', valueSchema: { kind: 'string' }, path: 'core/kernel.ts' }
const ports = (facts?: { pinned?: boolean; current?: boolean; unmetWhenOn?: boolean; protected?: boolean }): ValidatorPorts<typeof flag> => ({
  findSurface: (id) => [flag, file].find((s) => s.id === id),
  isKernelPath: (p) => p.startsWith('core/'),
  layerFacts: (s) => (s === flag ? { pinned: false, current: false, unmetWhenOn: false, protected: false, ...facts } : undefined),
  referenceExists: (r) => r === 'known',
})
const sug = (o: Record<string, unknown> = {}) => suggestionFromJSON({ id: 's', surfaceId: 'layer:x', clusterSignature: 'c', change: { kind: 'set', value: true }, evidenceRefs: ['r1'], ...o })
const ctx = { resolveEvidenceRef: () => true }

describe('validateSuggestionWith', () => {
  it('passes a sound suggestion', () => expect(validateSuggestionWith(sug(), ctx, ports())).toEqual({ ok: true, reasons: [] }))
  it('reports every reason that applies, in order', () => {
    const r = validateSuggestionWith(sug({ change: { kind: 'set', value: false }, evidenceRefs: [] }), {}, ports({ current: false, protected: true }))
    expect(r.reasons).toEqual(['already_in_force', 'unresolved_evidence'])
  })
  it('asks the ports about pinning, requirements and protection', () => {
    expect(validateSuggestionWith(sug(), ctx, ports({ pinned: true })).reasons).toEqual(['operator_pinned'])
    expect(validateSuggestionWith(sug(), ctx, ports({ unmetWhenOn: true })).reasons).toEqual(['unmet_requires'])
    expect(validateSuggestionWith(sug({ change: { kind: 'set', value: false } }), ctx, ports({ current: true, protected: true })).reasons).toEqual(['protected_layer_reduction'])
  })
  it('refuses an unknown surface, a kernel path, a noop and a bad value', () => {
    expect(validateSuggestionWith(sug({ surfaceId: 'nope' }), ctx, ports()).reasons).toEqual(['unknown_surface'])
    expect(validateSuggestionWith(sug({ surfaceId: 'file:k', change: { kind: 'set', value: 'x' } }), ctx, ports()).reasons).toEqual(['kernel_surface'])
    expect(validateSuggestionWith(sug({ change: { kind: 'set', value: 'x' } }), ctx, ports()).reasons).toEqual(['bad_value_shape'])
  })
  it('checks grant, size, forbidden ids, references, dismissed and model-limited', () => {
    const r = validateSuggestionWith(
      sug({ capabilityNeeds: ['net'], whyNotNoop: 'because of task-7', change: { kind: 'set', value: true, references: ['unknown'] }, clusterSignature: 'c' }),
      { ...ctx, forbiddenIds: ['task-7'], modelLimitedClusters: new Set(['c']), dismissedFingerprints: new Set([sug().fingerprint]), editSizeCap: 10 },
      ports(),
    )
    expect(r.reasons).toEqual(['dismissed_fingerprint', 'capability_beyond_grant', 'edit_too_large', 'model_limited_cluster', 'unknown_reference', 'task_specific_identifier'])
  })
})
