import type { ArticleMeta, SourceStatus } from './article-model.js'
import { addSnapshot as addSnapshotBy, compareClaimStatuses, compareSources, summarizeVersionChange, diffLines, type VersionChangeSummary, diffForDisplay, inlineDiff, isLargeChange, type DiffLine, type DisplayLine, type InlinePart, type RetentionRule } from '@buildaharness/runtime'
import { computeReadiness, type Readiness, type Snapshot } from './article-rules.js'

/**
 * Versions and what changed between them (article-model plan, section 7). Pure functions: a line diff of the text, the claims
 * whose shown status changed, the sources added, removed or changed, and the readiness counts side by side.
 */

export { diffLines, type DiffLine }

export interface VersionSide {
  markdown: string
  meta: ArticleMeta
}

export interface VersionComparison {
  text: DiffLine[]
  changedLines: number
  claims: { quote: string; from: SourceStatus | 'absent'; to: SourceStatus | 'absent' }[]
  sources: { id: string; address?: string; change: 'added' | 'removed' | 'changed' }[]
  readiness: { from: Readiness; to: Readiness }
}

export function compareVersions(from: VersionSide, to: VersionSide): VersionComparison {
  const text = diffLines(from.markdown, to.markdown)
  const claims = compareClaimStatuses(from, to) as VersionComparison['claims']
  const sources = compareSources(from, to) as VersionComparison['sources']
  return { text, changedLines: text.filter((l) => l.type !== 'same').length, claims, sources, readiness: { from: computeReadiness(from.meta), to: computeReadiness(to.meta) } }
}

/** What changed from one version to the next, in a form short enough for one line of a list (the shared `summarizeVersionChange`). */
export type ChangeSummary = VersionChangeSummary

export function summarizeChange(from: VersionSide | undefined, to: VersionSide): ChangeSummary {
  return summarizeVersionChange(from, to)
}

export const MAX_CHECKPOINTS = 20

/** The label of a version the page saved by itself, and how many of those are kept (the oldest go first). They do not count towards MAX_CHECKPOINTS. */
export const AUTOSAVE_LABEL = 'Autosaved'
export const MAX_AUTOSAVES = 30

const isAutosave = (s: Snapshot): boolean => s.kind === 'checkpoint' && s.label === AUTOSAVE_LABEL

/** The writer's retention: every published version is kept; at most `maxCheckpoints` of the newest checkpoints the writer or an action made; at most MAX_AUTOSAVES of the newest autosaved ones. The rules are the shared `addSnapshot`'s. */
export const writeRetention = (maxCheckpoints: number = MAX_CHECKPOINTS): RetentionRule<Snapshot>[] => [
  { match: (s) => s.kind === 'checkpoint' && !isAutosave(s), max: maxCheckpoints },
  { match: isAutosave, max: MAX_AUTOSAVES },
]

/** Adds a snapshot under the writer's retention (see `writeRetention`). */
export function addSnapshot(snapshots: readonly Snapshot[], snapshot: Snapshot, maxCheckpoints: number = MAX_CHECKPOINTS): Snapshot[] {
  return addSnapshotBy(snapshots, snapshot, writeRetention(maxCheckpoints))
}

export { isLargeChange, inlineDiff, diffForDisplay, type InlinePart, type DisplayLine }
