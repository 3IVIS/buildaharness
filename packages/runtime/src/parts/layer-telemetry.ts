// Writes a layer-telemetry row (from the harness's layer outcome builders) to the local experience store. Observational only: it never throws,
// and does nothing when the store is unavailable or there is no row. Shared part (parts.layer_telemetry).
import type { ExperienceStore, LayerTelemetryRow } from '@buildaharness/harness'

export function recordLayerTelemetry(store: ExperienceStore, row: LayerTelemetryRow | undefined, key: string): void {
  if (row === undefined) return
  try {
    if (!store.available) return
    store.updateExperienceStore(key, { ...row })
  } catch {
    // observational only
  }
}
