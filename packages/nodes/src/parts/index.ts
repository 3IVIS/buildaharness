// Descriptions of the shared parts (packages/runtime/src/parts and app-node), and the manifest the canvas and a
// generator read. scripts/part-descriptions.test.mjs fails when a part and its description disagree.
import { assemblyParts } from './assembly'
import { changeParts } from './changes'
import { chatParts } from './chat'
import { commandParts } from './commands'
import { cliParts } from './cli'
import { featureParts } from './features'
import { filesParts } from './files'
import { harnessParts } from './harness'
import { gateParts } from './gates'
import { goalParts } from './goals'
import { judgeParts } from './judges'
import { keyedParts } from './keyed'
import { formatParts } from './formats'
import { mailParts } from './mail'
import { memoryParts } from './memory'
import { modelParts } from './model'
import { nodePortParts } from './node-ports'
import { plansParts } from './plans'
import { runningParts } from './running'
import { screenParts } from './screen'
import { toolParts } from './tools'
import { treeParts } from './trees'
import { turnParts } from './turn'
import { updateParts } from './updates'
import type { PartDescription, PartsManifest } from './types'
import { webParts } from './web'
import { viewParts } from './views'
import { writeParts } from './write'

export type * from './types'

/** Ordered by id. */
export const parts: PartDescription[] = [...assemblyParts, ...modelParts, ...changeParts, ...chatParts, ...cliParts, ...commandParts, ...featureParts, ...filesParts, ...gateParts, ...harnessParts, ...goalParts, ...judgeParts, ...keyedParts, ...formatParts, ...runningParts, ...webParts, ...nodePortParts, ...plansParts, ...mailParts, ...memoryParts, ...screenParts, ...toolParts, ...treeParts, ...turnParts, ...updateParts, ...viewParts, ...writeParts].sort((a, b) => (a.id < b.id ? -1 : 1))

export const buildPartsManifest = (): PartsManifest => ({ manifestVersion: 1, parts })
