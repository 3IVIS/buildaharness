/**
 * AL9b — writes a layer-telemetry row (harness `layer-outcome.ts`) to the local experience store, through the shared
 * `layer_telemetry` part. The rows are already AL-10-shaped by their builders (enums/counts/ids/costs only); this only
 * persists them, and never throws.
 */
export { recordLayerTelemetry } from '@buildaharness/runtime'
