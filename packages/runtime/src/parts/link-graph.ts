/**
 * Part: typed links between the items of a record (a section rests on another, a claim is backed by a source), generic over the app's link
 * type. Drawing a link by hand (a drawn link is never changed by a model, and drawing one a model only proposed confirms it), the circle
 * check over one kind of link, and the one place a model's proposed link is built (its id, its clamped confidence, its origin). Pure.
 */
import { nextNumberedId } from './text-store'

export interface LinkEnd {
  type: string
  id: string
}

/** What a link must have; the app's own type adds what it likes. */
export interface GraphLink {
  id: string
  kind: string
  from: LinkEnd
  to: LinkEnd
  origin: string
  confidence?: number
  reason?: string
  at?: string
}

/** A model's number as a confidence between 0 and 1, or undefined when it is not a number. */
export function clampConfidence(value: unknown): number | undefined {
  return typeof value === 'number' ? Math.min(1, Math.max(0, value)) : undefined
}

/** The next free link id: the prefix and the first number above the list's length that no link uses. */
export function nextLinkId(links: readonly { id: string }[], prefix = 'lk'): string {
  return nextNumberedId(links.map((l) => l.id), (n) => `${prefix}${n}`, links.length + 1)
}

/** True when adding a `kind` link from `from` to `to` would make a circle among the links of that kind between items of `type`. */
export function wouldCycle(links: readonly GraphLink[], kind: string, type: string, from: string, to: string): boolean {
  const next = new Map<string, string[]>()
  for (const l of links) if (l.kind === kind && l.from.type === type && l.to.type === type) next.set(l.from.id, [...(next.get(l.from.id) ?? []), l.to.id])
  const seen = new Set<string>()
  const stack = [to]
  while (stack.length > 0) {
    const cur = stack.pop() as string
    if (cur === from) return true
    if (seen.has(cur)) continue
    seen.add(cur)
    stack.push(...(next.get(cur) ?? []))
  }
  return false
}

/** Words the part says to the person; the app's own are passed in. */
export interface DrawMessages {
  self: string
  ends: string
  exists: string
  cycle: string
}

export type DrawResult<L> = { ok: true; links: L[]; link: L } | { ok: false; reason: string }

/**
 * The writer draws a link by hand between two items of `type`. A link already there that was only proposed becomes confirmed (the writer
 * agreeing with it); one that is already confirmed or drawn is refused; a kind in `acyclic` is refused when it would close a circle. A new link
 * is origin `drawn`, so a model can never remove or change it. `make` builds the app's own link from the base.
 */
export function drawLink<L extends GraphLink>(
  links: readonly L[],
  rules: { from: string; to: string; kind: string; type: string; now: string; exists: (id: string) => boolean; acyclic?: string; idPrefix?: string; messages: DrawMessages; make: (base: GraphLink) => L },
): DrawResult<L> {
  const { from, to, kind, type, now, messages } = rules
  if (from === to) return { ok: false, reason: messages.self }
  if (!rules.exists(from) || !rules.exists(to)) return { ok: false, reason: messages.ends }
  const same = links.find((l) => l.kind === kind && l.from.id === from && l.to.id === to)
  if (same?.origin === 'proposed') {
    const link = { ...same, origin: 'confirmed', at: now } as L
    return { ok: true, link, links: links.map((l) => (l.id === same.id ? link : l)) }
  }
  if (same) return { ok: false, reason: messages.exists }
  if (rules.acyclic === kind && wouldCycle(links, kind, type, from, to)) return { ok: false, reason: messages.cycle }
  const link = rules.make({ id: nextLinkId(links, rules.idPrefix), from: { type, id: from }, to: { type, id: to }, kind, origin: 'drawn', at: now })
  return { ok: true, link, links: [...links, link] }
}

/** A link a model proposed: origin `proposed`, the confidence clamped to 0..1 (absent when it was not a number). */
export function proposedLink<L extends GraphLink>(
  links: readonly { id: string }[],
  input: { from: LinkEnd; to: LinkEnd; kind: string; confidence?: unknown; reason?: string; now: string; idPrefix?: string; make: (base: GraphLink) => L },
): L {
  return input.make({ id: nextLinkId(links, input.idPrefix), from: input.from, to: input.to, kind: input.kind, origin: 'proposed', confidence: clampConfidence(input.confidence), reason: input.reason, at: input.now })
}
