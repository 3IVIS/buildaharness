// The part descriptions the design is checked against: read as they are, so `support` is what the manifest says (design 4.3).
// A part is supported in a framework only where a named case ran it there; the exporter refuses the rest.
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import type { PartCatalogue } from '@buildaharness/flow-spec/design'

let shipped: PartCatalogue | undefined

/** The part descriptions of `@buildaharness/nodes` (`parts.json`). */
export function loadPartCatalogue(): PartCatalogue {
  if (!shipped) {
    const path = createRequire(import.meta.url).resolve('@buildaharness/nodes/parts.json')
    shipped = JSON.parse(readFileSync(path, 'utf8')) as PartCatalogue
  }
  return shipped
}
