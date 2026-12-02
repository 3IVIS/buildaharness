// Descriptions of the shared parts (packages/runtime/src/parts and app-node), and the manifest the canvas and a
// generator read. scripts/part-descriptions.test.mjs fails when a part and its description disagree.
import { changeParts } from './changes'
import { featureParts } from './features'
import { filesParts } from './files'
import { keyedParts } from './keyed'
import { formatParts } from './formats'
import { mailParts } from './mail'
import { memoryParts } from './memory'
import { modelParts } from './model'
import { nodePortParts } from './node-ports'
import { runningParts } from './running'
import { screenParts } from './screen'
import { toolParts } from './tools'
import type { PartDescription, PartsManifest } from './types'
import { webParts } from './web'
import { writeParts } from './write'

export type * from './types'

/** Ordered by id. */
export const parts: PartDescription[] = [...modelParts, ...changeParts, ...featureParts, ...filesParts, ...keyedParts, ...formatParts, ...runningParts, ...webParts, ...nodePortParts, ...mailParts, ...memoryParts, ...screenParts, ...toolParts, ...writeParts].sort((a, b) => (a.id < b.id ? -1 : 1))

export const buildPartsManifest = (): PartsManifest => ({ manifestVersion: 1, parts })
