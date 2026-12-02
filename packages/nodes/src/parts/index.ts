// Descriptions of the shared parts (packages/runtime/src/parts and app-node), and the manifest the canvas and a
// generator read. scripts/part-descriptions.test.mjs fails when a part and its description disagree.
import { changeParts } from './changes'
import { featureParts } from './features'
import { filesParts } from './files'
import { modelParts } from './model'
import { nodePortParts } from './node-ports'
import { runningParts } from './running'
import { screenParts } from './screen'
import type { PartDescription, PartsManifest } from './types'
import { webParts } from './web'

export type * from './types'

/** Ordered by id. */
export const parts: PartDescription[] = [...modelParts, ...changeParts, ...featureParts, ...filesParts, ...runningParts, ...webParts, ...nodePortParts, ...screenParts].sort((a, b) => (a.id < b.id ? -1 : 1))

export const buildPartsManifest = (): PartsManifest => ({ manifestVersion: 1, parts })
