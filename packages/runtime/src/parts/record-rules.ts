/**
 * Part: the rules that keep a person's work safe when a model proposes changes to the records around a text (links between records,
 * a review mark on a section, references between records). Each returns a new value or a refusal with a reason, never mutates, never
 * deletes silently. Generic over the app's records: the fields it reads are the ones named in the types here; who counts as the person
 * (the owner) and which origins are protected come from the caller, and so does the wording of a refusal. Pure.
 */

export type Refusal = { ok: false; reason: string }

// ---------------------------------------------------------------- links

export interface LinkRuleMessages {
  /** `No link ${id}.` */
  missing: (id: string) => string
  /** Said when a protected link is removed by someone who may not. */
  protectedLink: string
  /** Said when someone who is not the owner confirms. */
  notOwner: string
}

export interface LinkRule {
  /** The origins that only the owner may remove (a confirmed or hand-drawn link). */
  protectedOrigins: readonly string[]
  messages: LinkRuleMessages
}

/** Removes a link. A protected link goes only when `byOwner`; the others go for anyone. */
export function removeLinkRule<L extends { id: string; origin: string }, M extends { links: readonly L[] }>(meta: M, linkId: string, byOwner: boolean, rule: LinkRule): { ok: true; meta: M } | Refusal {
  const link = meta.links.find((l) => l.id === linkId)
  if (!link) return { ok: false, reason: rule.messages.missing(linkId) }
  if (rule.protectedOrigins.includes(link.origin) && !byOwner) return { ok: false, reason: rule.messages.protectedLink }
  return { ok: true, meta: { ...meta, links: meta.links.filter((l) => l.id !== linkId) } }
}

/** Confirms a link: only the owner may; its origin becomes `confirmedOrigin`. */
export function confirmLinkRule<L extends { id: string; origin: string }, M extends { links: readonly L[] }>(meta: M, linkId: string, byOwner: boolean, rule: LinkRule & { confirmedOrigin: string }): { ok: true; meta: M } | Refusal {
  if (!byOwner) return { ok: false, reason: rule.messages.notOwner }
  const link = meta.links.find((l) => l.id === linkId)
  if (!link) return { ok: false, reason: rule.messages.missing(linkId) }
  return { ok: true, meta: { ...meta, links: meta.links.map((l) => (l.id === linkId ? { ...l, origin: rule.confirmedOrigin } : l)) } }
}

// ---------------------------------------------------------------- review mark

export interface ReviewRule<State extends string> {
  /** The state that says "look at this" (`needs_review`). A model may set it. */
  flagged: State
  /** The state only the owner may set (`clean`). */
  cleared: State
  /** Who may set the flag besides the owner. */
  flaggers: readonly string[]
  /** The owner: the person. */
  owner: string
  messages: { flagNotAllowed: string; clearNotAllowed: string; leaveFlaggedNotAllowed: string }
}

/**
 * Whether `by` may move a record from `current` to `next`. A model may flag a record for review; it can never clear the flag, and only
 * the owner can mark a record cleared.
 */
export function reviewTransition<State extends string>(current: State, next: State, by: string, rule: ReviewRule<State>): { ok: true } | Refusal {
  if (next === rule.flagged && by !== rule.owner && !rule.flaggers.includes(by)) return { ok: false, reason: rule.messages.flagNotAllowed }
  if (next === rule.cleared && by !== rule.owner) return { ok: false, reason: rule.messages.clearNotAllowed }
  if (current === rule.flagged && next !== rule.flagged && by !== rule.owner) return { ok: false, reason: rule.messages.leaveFlaggedNotAllowed }
  return { ok: true }
}

// ---------------------------------------------------------------- references

export interface Reference {
  /** Which collection the id must be in. */
  type: string
  id: string
  /** How the problem starts: `refers to a`, `is anchored to a`, `conflicts with a`, `has a`. */
  lead: string
  /** What the reference is called in the sentence, when not its type (`parent`). */
  noun?: string
}

export interface Dangling {
  where: string
  message: string
}

/** Every reference whose id is not in its collection, as `where` plus `${lead} ${noun ?? type} ${id} that does not exist`. Reported in the order given; nothing is deleted. */
export function findDanglingReferences(items: readonly { where: string; refs: readonly Reference[] }[], known: Readonly<Record<string, ReadonlySet<string>>>): Dangling[] {
  const problems: Dangling[] = []
  for (const item of items) {
    for (const r of item.refs) {
      if (!known[r.type]?.has(r.id)) problems.push({ where: item.where, message: `${r.lead} ${r.noun ?? r.type} ${r.id} that does not exist` })
    }
  }
  return problems
}
