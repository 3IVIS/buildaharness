import { effectiveClaimStatus } from './claim-check'
import { diffLines } from './versions'

/**
 * Part: what changed between two versions of a text, read from the words and the metadata (sections, claims, sources) of each. The line diff of
 * the words, the claims whose shown status changed, the sources added, removed or changed, and a short summary of it for one line of a history.
 * Pure; no model.
 */

export interface VersionChangeSide {
  markdown: string
  meta: {
    sections: readonly { heading: string; span: { start: number; end: number } }[]
    claims: readonly { quote: string; kind: string; sourceStatus: string; check?: { claimText: string; sourceFingerprints: Record<string, string> } }[]
    sources: readonly { id: string; address?: string; fingerprint?: string; freshness?: string }[]
  }
}

export interface ClaimStatusChange {
  quote: string
  from: string
  to: string
}

export interface SourceChange {
  id: string
  address?: string
  change: 'added' | 'removed' | 'changed'
}

/** The factual claims whose shown status changed, appeared (`from: 'absent'`) or went (`to: 'absent'`), by their quote. */
export function compareClaimStatuses(from: VersionChangeSide, to: VersionChangeSide): ClaimStatusChange[] {
  const status = (side: VersionChangeSide): Map<string, string> => new Map(side.meta.claims.filter((c) => c.kind === 'factual').map((c) => [c.quote, effectiveClaimStatus(c, side.meta.sources)]))
  const a = status(from)
  const b = status(to)
  const claims: ClaimStatusChange[] = []
  for (const [quote, s] of b) if (a.get(quote) !== s) claims.push({ quote, from: a.get(quote) ?? 'absent', to: s })
  for (const [quote, s] of a) if (!b.has(quote)) claims.push({ quote, from: s, to: 'absent' })
  return claims
}

/** The sources added, changed (another fingerprint) or removed, by id. */
export function compareSources(from: VersionChangeSide, to: VersionChangeSide): SourceChange[] {
  const sa = new Map(from.meta.sources.map((s) => [s.id, s]))
  const sb = new Map(to.meta.sources.map((s) => [s.id, s]))
  const sources: SourceChange[] = []
  for (const [id, s] of sb) {
    const old = sa.get(id)
    if (!old) sources.push({ id, address: s.address, change: 'added' })
    else if (old.fingerprint !== s.fingerprint) sources.push({ id, address: s.address, change: 'changed' })
  }
  for (const [id, s] of sa) if (!sb.has(id)) sources.push({ id, address: s.address, change: 'removed' })
  return sources
}

export interface VersionChangeSummary {
  /** No earlier version to compare with. */
  first: boolean
  added: number
  removed: number
  /** Headings of the sections whose text changed, were added or were removed (`Opening` for the one before the first heading). */
  sections: string[]
  /** Claims whose shown status changed, appeared or disappeared. */
  claims: number
  /** Sources added, removed or changed. */
  sources: number
}

const sectionTexts = (side: VersionChangeSide): Map<string, string> => new Map(side.meta.sections.map((sec) => [sec.heading, side.markdown.slice(sec.span.start, sec.span.end)]))

/** What changed from one version to the next, short enough for one line of a list. `from` is undefined for the first version. */
export function summarizeVersionChange(from: VersionChangeSide | undefined, to: VersionChangeSide): VersionChangeSummary {
  if (!from) return { first: true, added: to.markdown === '' ? 0 : to.markdown.split('\n').length, removed: 0, sections: [], claims: 0, sources: 0 }
  const text = diffLines(from.markdown, to.markdown)
  const a = sectionTexts(from)
  const b = sectionTexts(to)
  const names: string[] = []
  for (const [heading, t] of b) if (a.get(heading) !== t) names.push(heading || 'Opening')
  for (const heading of a.keys()) if (!b.has(heading)) names.push(heading || 'Opening')
  return {
    first: false,
    added: text.filter((l) => l.type === 'add').length,
    removed: text.filter((l) => l.type === 'del').length,
    sections: [...new Set(names)],
    claims: compareClaimStatuses(from, to).length,
    sources: compareSources(from, to).length,
  }
}
