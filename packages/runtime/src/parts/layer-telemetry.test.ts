import type { ExperienceStore, LayerTelemetryRow } from '@buildaharness/harness'
import { recordLayerTelemetry } from './layer-telemetry'

const row = { layer: 'x' } as unknown as LayerTelemetryRow
const store = (over: Record<string, unknown>) => ({ available: true, updateExperienceStore: vi.fn(), ...over }) as unknown as ExperienceStore & { updateExperienceStore: ReturnType<typeof vi.fn> }

describe('recordLayerTelemetry', () => {
  it('writes a copy of the row under the key', () => {
    const s = store({})
    recordLayerTelemetry(s, row, 'k')
    expect(s.updateExperienceStore).toHaveBeenCalledWith('k', { layer: 'x' })
  })

  it('does nothing without a row or with an unavailable store, and never throws', () => {
    const s = store({ available: false })
    recordLayerTelemetry(s, row, 'k')
    recordLayerTelemetry(store({}), undefined, 'k')
    expect(s.updateExperienceStore).not.toHaveBeenCalled()
    expect(() => recordLayerTelemetry(store({ updateExperienceStore: () => { throw new Error('x') } }), row, 'k')).not.toThrow()
  })
})
