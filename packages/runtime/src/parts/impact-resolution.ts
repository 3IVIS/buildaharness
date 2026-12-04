/**
 * Part: what else a change touches, over ports. After something changes a model judges which other sections need a look and which claims a changed
 * source puts in doubt; this part holds everything around that judgement: where to look first (the items a changed one is linked to), how much of
 * each section the model is shown, and applying the answer: ids the model made up are skipped and reported, the model may flag an item for review
 * but never clear one, a changed item is never flagged itself, and a link it proposes is added only when the ends exist and it is new. Every
 * judgement of meaning is the model's; the prompt and the record are the app's.
 */
import type { GraphLink } from './link-graph'

/** The start of a text, for a section that is only listed: cut at `max` characters, with how many were left out. */
export function openingOf(text: string, max: number): string {
  const t = text.trim()
  return t.length > max ? `${t.slice(0, max)}… [${t.length - max} more characters not shown]` : t
}

/** Item ids connected to the changed ones by a link of one of `kinds` between items of `type`, in either direction. */
export function linkedItemIds(links: readonly GraphLink[], kinds: readonly string[], type: string, changed: readonly string[]): Set<string> {
  const out = new Set<string>()
  for (const l of links) {
    if (!kinds.includes(l.kind) || l.from.type !== type || l.to.type !== type) continue
    if (changed.includes(l.from.id)) out.add(l.to.id)
    if (changed.includes(l.to.id)) out.add(l.from.id)
  }
  return out
}

export interface ImpactPorts<M, L> {
  itemExists(id: string): boolean
  /** Marks the item as needing review for the reason, or refuses with the reason it did. */
  flag(meta: M, id: string, reason: string): { ok: true; meta: M } | { ok: false; reason: string }
  linkExists(meta: M, kind: string, from: string, to: string): boolean
  /** Adds a proposed link and returns the record with it. */
  addLink(meta: M, link: { from: string; to: string; kind: string; confidence: unknown; reason?: string }): { meta: M; link: L }
  /** The kind a model's link kind means (an unknown one is the default kind). */
  linkKind(raw: unknown): string
  /** Words for the person. */
  words: { defaultReason: (reason: unknown) => string; missingItem: (id: string) => string; missingLinkEnd: (from: string, to: string) => string }
}

export interface ImpactResult<M, L> {
  meta: M
  flagged: { sectionId: string; reason: string }[]
  proposedLinks: L[]
  skipped: string[]
}

/** Applies the model's `affected` and `newLinks` lists. `changed` are the items that were changed themselves. */
export function applyImpact<M, L>(meta: M, answer: { affected: unknown[]; newLinks?: unknown }, changed: readonly string[], ports: ImpactPorts<M, L>): ImpactResult<M, L> {
  const skipped: string[] = []
  const flagged: { sectionId: string; reason: string }[] = []
  let next = meta
  for (const a of answer.affected as Record<string, unknown>[]) {
    const id = typeof a?.sectionId === 'string' ? a.sectionId : ''
    const reason = ports.words.defaultReason(a?.reason)
    if (!ports.itemExists(id)) {
      skipped.push(ports.words.missingItem(id))
      continue
    }
    if (changed.includes(id) || flagged.some((f) => f.sectionId === id)) continue
    const r = ports.flag(next, id, reason)
    if (!r.ok) {
      skipped.push(r.reason)
      continue
    }
    next = r.meta
    flagged.push({ sectionId: id, reason })
  }
  const proposedLinks: L[] = []
  for (const nl of Array.isArray(answer.newLinks) ? (answer.newLinks as Record<string, unknown>[]) : []) {
    const from = typeof nl?.from === 'string' ? nl.from : ''
    const to = typeof nl?.to === 'string' ? nl.to : ''
    const kind = ports.linkKind(nl?.kind)
    if (!ports.itemExists(from) || !ports.itemExists(to) || from === to) {
      skipped.push(ports.words.missingLinkEnd(from, to))
      continue
    }
    if (ports.linkExists(next, kind, from, to)) continue
    const added = ports.addLink(next, { from, to, kind, confidence: nl.confidence, reason: typeof nl.reason === 'string' ? nl.reason : undefined })
    next = added.meta
    proposedLinks.push(added.link)
  }
  return { meta: next, flagged, proposedLinks, skipped }
}

export interface SourceImpactEntry {
  claimId: string
  impact: 'none' | 'recheck' | 'likely_wrong'
  reason: string
}

export interface SourceImpactPorts<M> {
  /** The ids of the claims that cite the changed source. */
  claimIds: string[]
  /** Marks the claim as needing a re-check. */
  recheck(meta: M, claimId: string): M
  /** Flags the claim's section for review (a claim that is likely wrong). */
  flagSection(meta: M, claimId: string, reason: string): M
}

/** Applies the model's per-claim judgement of a changed source: only claims that cite it count, and only a known impact. */
export function applySourceImpacts<M>(meta: M, impacts: unknown[], ports: SourceImpactPorts<M>): { meta: M; impacts: SourceImpactEntry[] } {
  const out: SourceImpactEntry[] = []
  let next = meta
  for (const i of impacts as Record<string, unknown>[]) {
    const claimId = ports.claimIds.find((id) => id === i?.claimId)
    const impact = i?.impact === 'recheck' || i?.impact === 'likely_wrong' || i?.impact === 'none' ? i.impact : undefined
    if (!claimId || !impact) continue
    const reason = typeof i.reason === 'string' ? i.reason : ''
    out.push({ claimId, impact, reason })
    if (impact === 'none') continue
    next = ports.recheck(next, claimId)
    if (impact === 'likely_wrong') next = ports.flagSection(next, claimId, reason)
  }
  return { meta: next, impacts: out }
}
