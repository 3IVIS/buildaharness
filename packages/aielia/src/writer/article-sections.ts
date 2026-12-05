import { parseHeadings, reconcileHeadingSections } from '@buildaharness/runtime'
import type { Section } from './article-model.js'

/**
 * Sections from the Markdown (headings define sections) and their re-anchoring after the text changes. Structure only:
 * a section keeps its id when its heading is unchanged, or when it is the one heading that changed in an otherwise
 * unchanged outline. Anything less certain gets a new id and the old record is reported as removed, never dropped silently.
 */

export type { ParsedHeading } from '@buildaharness/runtime'

/** ATX headings outside fenced code; the parser is the shared `parseHeadings` part. */
export const parseSections = parseHeadings

export interface ReconcileResult {
  sections: Section[]
  /** Ids kept, with the new heading when it was renamed. */
  kept: { id: string; renamedFrom?: string }[]
  created: string[]
  /** Previous sections that no longer match anything; shown to the writer, not deleted without that. */
  removed: Section[]
}

/** The reconcile is the shared `reconcileHeadingSections` part; this gives it Aielia's section type and its clean starting review. */
export function reconcileSections(previous: readonly Section[], markdown: string, newId: (taken: ReadonlySet<string>) => string): ReconcileResult {
  return reconcileHeadingSections<Section>(previous, markdown, { newId, freshReview: { state: 'clean' } })
}
