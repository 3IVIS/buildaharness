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

/** The nodes this package ships. */
export const registry = createRegistry([greet])
