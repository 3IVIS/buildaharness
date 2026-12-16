import { greet } from './nodes/greet'
import { createRegistry } from './registry'

export type * from './contract'
export { defineNode, NodeError, type NodeErrorCode } from './node'
export { createRegistry, buildManifest, type NodeRegistry, type Manifest, type ManifestEntry, type JsonSchema } from './registry'
export { validateFlow } from './wiring'
export { createNodeHost, type NodeHostOptions } from './host'
export { flowBuilder, FlowBuilder, type BuiltFlow } from './builder'
export { runTraced } from './trace'
export { renderPrompt } from './prompts'
export { resolveSettings } from './settings'
export { greet }
export { parts, buildPartsManifest } from './parts'
export type * from './parts/types'
export {
  requiredCapabilities,
  environmentsFor,
  whereItRuns,
  partCapabilities,
  partCapabilityReasons,
  capabilityData,
  USES as CAPABILITY_USES,
  DECISION_NEEDS as CAPABILITY_DECISION_NEEDS,
} from './capabilities'
export type * from './capabilities'

/** The nodes this package ships. */
export const registry = createRegistry([greet])
