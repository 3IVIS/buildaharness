/**
 * Part: attaching a source to the text under the cursor, generic over the app's record. The claims whose text overlaps the stretch get the
 * source; when there is none a claim is made for the stretch (in the section it lies in). The links are hand-drawn, so a model can never remove
 * them, and a drawn link replaces a mere proposal. A claim that had no source is marked as having one. Pure: the record goes in, the new one comes out.
 */
import { sectionAt } from './text-sections'

export interface AttachRecord<S, C, L> {
  sections: S[]
  claims: C[]
  links: L[]
}

export interface AttachPorts<C, L, R> {
  /** The claims whose text overlaps the stretch. */
  claimsIn(claims: readonly C[], range: { start: number; end: number }): C[]
  /** The claim made for a stretch that has none, in the section it lies in. It is already marked as having a source. */
  newClaim(record: R, sectionId: string, unit: { start: number; end: number; quote: string }): C
  newLink(record: R, claimId: string): L
  isSupportOf(link: L, claimId: string): boolean
  linkId(link: L): string
  isProposed(link: L): boolean
  /** The proposed link as drawn. */
  asDrawn(link: L): L
  /** The claim marked as having a source, when it had none. */
  withSource(claim: C): C
  claimId(claim: C): string
  noSection: string
}

export type AttachOutcome<R> = { ok: true; record: R; claimIds: string[]; createdClaim: boolean } | { ok: false; reason: string }

export function attachSourceToRange<S extends { id: string; span: { start: number; end: number } }, C, L, R extends AttachRecord<S, C, L>>(
  record: R,
  unit: { start: number; end: number; quote: string },
  ports: AttachPorts<C, L, R>,
): AttachOutcome<R> {
  let next = record
  let targets = ports.claimsIn(next.claims, unit)
  let created = false
  if (targets.length === 0) {
    const section = sectionAt(next.sections, unit.start)
    if (!section) return { ok: false, reason: ports.noSection }
    const claim = ports.newClaim(next, section.id, unit)
    next = { ...next, claims: [...next.claims, claim] }
    targets = [claim]
    created = true
  }
  const claimIds: string[] = []
  for (const c of targets) {
    const id = ports.claimId(c)
    claimIds.push(id)
    const existing = next.links.find((l) => ports.isSupportOf(l, id))
    if (existing) {
      if (ports.isProposed(existing)) next = { ...next, links: next.links.map((l) => (ports.linkId(l) === ports.linkId(existing) ? ports.asDrawn(l) : l)) }
      continue
    }
    const link = ports.newLink(next, id)
    next = { ...next, links: [...next.links, link], claims: next.claims.map((x) => (ports.claimId(x) === id ? ports.withSource(x) : x)) }
  }
  return { ok: true, record: next, claimIds, createdClaim: created }
}
