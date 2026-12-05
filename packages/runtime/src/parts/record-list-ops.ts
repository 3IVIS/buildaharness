/**
 * Part: edits of a record's keyed lists, generic over the record's own types. A document-like record keeps lists (comments, corrections,
 * claims, sources, links); these are the operations the apps repeat on them, as pure functions of the lists, so the app only reads and
 * writes the record and words its own refusals. Nothing here knows an app's field names beyond the ones passed in.
 */

export type ListRefusal = { ok: false; reason: string }

/** The list with the item of the id changed by `change`; the other items are the same objects. */
export function updateById<T extends { id: string }>(items: readonly T[], id: string, change: (item: T) => T): T[] {
  return items.map((x) => (x.id === id ? change(x) : x))
}

/**
 * An edit of an item that has one required text field and one optional one (a comment's text and decision; a correction's note and what it
 * supersedes). A patch field that is given is trimmed; the required one may not end up empty (`emptyReason`); the optional one becomes absent
 * when empty. A missing item is `missingReason`. Both fields are set on the item, the optional one possibly to undefined.
 */
export function editTextItem<T extends { id: string }>(
  items: readonly T[],
  id: string,
  patch: Record<string, string | undefined>,
  rule: { required: keyof T & string; optional: keyof T & string; missingReason: string; emptyReason: string },
): { ok: true; items: T[] } | ListRefusal {
  const item = items.find((x) => x.id === id)
  if (!item) return { ok: false, reason: rule.missingReason }
  const given = patch[rule.required]
  const required = given !== undefined ? given.trim() : (item[rule.required] as unknown as string)
  if (!required) return { ok: false, reason: rule.emptyReason }
  const givenOptional = patch[rule.optional]
  const optional = givenOptional !== undefined ? givenOptional.trim() || undefined : (item[rule.optional] as unknown as string | undefined)
  return { ok: true, items: updateById(items, id, (x) => ({ ...x, [rule.required]: required, [rule.optional]: optional })) }
}

/** The items without the one of the id, and every other item's list of ids (`refsField`) without it. */
export function removeItemAndRefs<T extends { id: string }>(items: readonly T[], id: string, refsField: keyof T & string): T[] {
  return items.filter((x) => x.id !== id).map((x) => ({ ...x, [refsField]: (x[refsField] as unknown as string[]).filter((o) => o !== id) }))
}

/** The claim a person confirms (and may give another kind): it is no longer marked for a check, and an author of 'model' becomes 'mixed'. */
export function confirmItem<C extends { id: string; kind: string; author: string }>(claims: readonly C[], id: string, kind?: string): C[] {
  return updateById(claims, id, (c) => ({ ...c, confirmed: true, needsRecheck: undefined, kind: kind ?? c.kind, author: c.author === 'model' ? 'mixed' : c.author }))
}

export interface SupportLink {
  id: string
  kind: string
  from: { id: string }
  to: { id: string }
}

export interface SupportStatuses {
  /** The claim's status when nothing backs it. */
  none: string
  /** The status once something is attached. */
  attached: string
}

export function hasSupportLink(links: readonly SupportLink[], linkKind: string, claimId: string, sourceId: string): boolean {
  return links.some((l) => l.kind === linkKind && l.from.id === claimId && l.to.id === sourceId)
}

/** The lists with the link added, and a claim that had no source marked as having one. */
export function withSupportLink<C extends { id: string; sourceStatus: string }, L extends SupportLink>(lists: { claims: readonly C[]; links: readonly L[] }, claimId: string, link: L, statuses: SupportStatuses): { claims: C[]; links: L[] } {
  const claims = lists.claims.map((c) => (c.id === claimId && c.sourceStatus === statuses.none ? { ...c, sourceStatus: statuses.attached } : c))
  return { claims, links: [...lists.links, link] }
}

/** After a link was removed: a claim that was marked as having a source and has no backing link left goes back to having none. */
export function claimsAfterDetach<C extends { id: string; sourceStatus: string }, L extends SupportLink>(claims: readonly C[], linksNow: readonly L[], linkKind: string, claimId: string, statuses: SupportStatuses): C[] {
  const stillBacked = linksNow.some((l) => l.kind === linkKind && l.from.id === claimId)
  return claims.map((c) => (c.id === claimId && !stillBacked && c.sourceStatus === statuses.attached ? { ...c, sourceStatus: statuses.none } : c))
}

/**
 * Removes sources that a run added for a claim, and every link that ends at them. A claim left with no backing (as counted by the caller's
 * `remaining`, over the lists as they now are) is reset by `reset` (its status back to none and its check cleared).
 */
export function withoutFoundSources<C extends { id: string }, S extends { id: string }, L extends { to: { type: string; id: string } }>(
  lists: { claims: readonly C[]; sources: readonly S[]; links: readonly L[] },
  claimId: string,
  sourceIds: readonly string[],
  sourceType: string,
  remaining: (lists: { sources: S[]; links: L[] }) => number,
  reset: Partial<C>,
): { claims: C[]; sources: S[]; links: L[] } {
  const gone = new Set(sourceIds)
  const sources = lists.sources.filter((x) => !gone.has(x.id))
  const links = lists.links.filter((l) => !(l.to.type === sourceType && gone.has(l.to.id)))
  const left = remaining({ sources, links })
  const claims = lists.claims.map((c) => (c.id === claimId && left === 0 ? { ...c, ...reset } : c))
  return { claims, sources, links }
}
