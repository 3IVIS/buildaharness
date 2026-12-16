// The part descriptions the generator ships with, read from `parts.json` next to `dist` (a copy of `packages/nodes/parts.json`; a test
// holds the two equal, `npm run sync:parts` refreshes it). Node only: a page passes its own catalogue to the generator.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { PartCatalogue } from '@buildaharness/flow-spec/design'
import { provideCatalogue } from './generate.js'

let shipped: PartCatalogue | undefined
provideCatalogue(() => {
  if (!shipped) shipped = JSON.parse(readFileSync(fileURLToPath(new URL('../parts.json', import.meta.url)), 'utf8')) as PartCatalogue
  return shipped
})
