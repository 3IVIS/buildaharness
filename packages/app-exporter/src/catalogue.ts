// The part descriptions the design is checked against, with what this exporter can do with them laid over their `support` field.
// Every shipped part says `missing` for every framework until a named case passes against the real framework (design 4.3); the
// three parts below are the ones this exporter lowers, claimed `partial` for the Python three: no spending cap, no stop, no progress,
// one batch at a time, and a person confirms the apply step in the node service as well.
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import type { PartCatalogue } from '@buildaharness/flow-spec/design'
import { EXPORT_RUNTIMES } from './version.js'

let shipped: PartCatalogue | undefined

/** The part descriptions of `@buildaharness/nodes` (`parts.json`). */
export function loadPartCatalogue(): PartCatalogue {
  if (!shipped) {
    const path = createRequire(import.meta.url).resolve('@buildaharness/nodes/parts.json')
    shipped = JSON.parse(readFileSync(path, 'utf8')) as PartCatalogue
  }
  return shipped
}

/** The parts the exporter has a lowering for, and how well they carry over. Move to the part descriptions when `support` is generated from cases. */
export const EXPORT_PART_SUPPORT: Record<string, 'partial'> = {
  'parts.documents': 'partial',
  'parts.judge_batch': 'partial',
  'parts.file_move': 'partial',
}

export function withExportSupport(catalogue: PartCatalogue): PartCatalogue {
  return {
    ...catalogue,
    parts: catalogue.parts.map((p) => {
      const level = EXPORT_PART_SUPPORT[p.id]
      if (!level) return p
      return { ...p, support: { ...p.support, ...Object.fromEntries(EXPORT_RUNTIMES.map((r) => [r, level])) } }
    }),
  }
}
