import type { ArticleMeta, SourceStatus } from './article-model.js'
import { addSnapshot as addSnapshotBy, diffLines, diffForDisplay, inlineDiff, isLargeChange, type DiffLine, type DisplayLine, type InlinePart, type RetentionRule } from '@buildaharness/runtime'
import { computeReadiness, effectiveSourceStatus, type Readiness, type Snapshot } from './article-rules.js'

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
  const status = (side: VersionSide): Map<string, SourceStatus> => new Map(side.meta.claims.filter((c) => c.kind === 'factual').map((c) => [c.quote, effectiveSourceStatus(c, side.meta.sources)]))
  const a = status(from)
  const b = status(to)
  const claims: VersionComparison['claims'] = []
  for (const [quote, s] of b) if (a.get(quote) !== s) claims.push({ quote, from: a.get(quote) ?? 'absent', to: s })
  for (const [quote, s] of a) if (!b.has(quote)) claims.push({ quote, from: s, to: 'absent' })
  const sa = new Map(from.meta.sources.map((s) => [s.id, s]))
  const sb = new Map(to.meta.sources.map((s) => [s.id, s]))
  const sources: VersionComparison['sources'] = []
  for (const [id, s] of sb) {
    const old = sa.get(id)
    if (!old) sources.push({ id, address: s.address, change: 'added' })
    else if (old.fingerprint !== s.fingerprint) sources.push({ id, address: s.address, change: 'changed' })
  }
  for (const [id, s] of sa) if (!sb.has(id)) sources.push({ id, address: s.address, change: 'removed' })
  return { text, changedLines: text.filter((l) => l.type !== 'same').length, claims, sources, readiness: { from: computeReadiness(from.meta), to: computeReadiness(to.meta) } }
}

export interface ChangeSummary {
  /** No earlier version to compare with. */
  first: boolean
  added: number
  removed: number
  /** Headings of the sections whose text changed, were added or were removed. */
  sections: string[]
  /** Claims whose shown status changed, appeared or disappeared. */
  claims: number
  /** Sources added, removed or changed. */
  sources: number
}

function sectionTexts(side: VersionSide): Map<string, string> {
  return new Map(side.meta.sections.map((sec) => [sec.heading, side.markdown.slice(sec.span.start, sec.span.end)]))
}

/** What changed from one version to the next, in a form short enough for one line of a list. `from` is undefined for the first version. */
export function summarizeChange(from: VersionSide | undefined, to: VersionSide): ChangeSummary {
  if (!from) return { first: true, added: to.markdown === '' ? 0 : to.markdown.split('\n').length, removed: 0, sections: [], claims: 0, sources: 0 }
  const cmp = compareVersions(from, to)
  const a = sectionTexts(from)
  const b = sectionTexts(to)
  const names: string[] = []
  for (const [heading, text] of b) if (a.get(heading) !== text) names.push(heading || 'Opening')
  for (const heading of a.keys()) if (!b.has(heading)) names.push(heading || 'Opening')
  return {
    first: false,
    added: cmp.text.filter((l) => l.type === 'add').length,
    removed: cmp.text.filter((l) => l.type === 'del').length,
    sections: [...new Set(names)],
    claims: cmp.claims.length,
    sources: cmp.sources.length,
  }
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
