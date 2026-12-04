import { findNearest } from './text-anchor'
import { sectionAt } from './text-sections'
import { nextNumberedId } from './text-store'

/**
 * Part: matching the claims a model found in a text with the claims already stored, by the rules that keep a person's work safe. The model
 * says which statements are claims and which stored claim each one is (by meaning); this part checks that every quote is really in the text,
 * gives the claim its section from the text's own structure, and applies the match rules:
 *  - a sure match keeps the id; changed wording goes through the caller's `editText` (which resets what depended on the old wording);
 *  - an unsure match keeps the claim and marks it `needsRecheck`: not dropped, not silently re-created;
 *  - a confirmed claim the model no longer finds is kept and marked for a check, never dropped silently;
 *  - an unconfirmed claim that is gone is dropped but reported;
 *  - what the model says about a confirmed claim never changes its kind.
 * Generic over the app's claim and section types: the fields it reads are the ones named in `StoredClaim`. Pure.
 */

export interface ModelClaim<K extends string = string> {
  quote: string
  kind: K
  /** The id of the stored claim this is the same claim as, or null when it is new. */
  matchesId: string | null
  /** True when the model is certain it is the same claim. */
  sure: boolean
}

export interface StoredClaim {
  id: string
  sectionId: string
  quote: string
  position: number
  kind: string
  confirmed: boolean
  needsRecheck?: boolean
}

export interface ReconcileHooks<C extends StoredClaim, S extends { id: string }> {
  /** The claim with new wording; what its old wording supported is the app's to reset. */
  editText: (claim: C, quote: string) => C
  /** A claim the model found that is not stored yet. */
  create: (made: { id: string; section: S; quote: string; position: number; kind: string }) => C
  /** The form of a new id from a number (default `k3`). */
  makeId?: (n: number) => string
}

export interface ReconcileResult<C> {
  /** Every claim now, in text order. */
  claims: C[]
  added: string[]
  matched: string[]
  /** Kept but marked `needsRecheck` because the match was unsure or a confirmed claim could not be found. */
  flagged: string[]
  /** Unconfirmed claims that no longer exist in the text. */
  removed: C[]
  /** Model claims whose quote is not in the text, so they cannot be anchored. Reported, not stored. */
  unanchored: string[]
}

/** The model's list of claims as the answer type, or undefined when it is not a list. An entry without a quote is skipped; an unknown kind is `factual`. */
export function readModelClaims<K extends string>(raw: unknown, kinds: readonly K[], fallback: K): ModelClaim<K>[] | undefined {
  if (!raw || typeof raw !== 'object' || !Array.isArray((raw as { claims?: unknown }).claims)) return undefined
  const out: ModelClaim<K>[] = []
  for (const c of (raw as { claims: Record<string, unknown>[] }).claims) {
    if (!c || typeof c.quote !== 'string' || !c.quote.trim()) continue
    const kind = (kinds as readonly unknown[]).includes(c.kind) ? (c.kind as K) : fallback
    out.push({ quote: c.quote, kind, matchesId: typeof c.matchesId === 'string' ? c.matchesId : null, sure: c.sure === true })
  }
  return out
}

/** Sections grouped so one call stays within a size bound. A section larger than the bound goes alone; a group with no text is left out. */
export function batchSections<S extends { span: { start: number; end: number } }>(sections: readonly S[], markdown: string, maxChars: number): S[][] {
  const batches: S[][] = []
  let current: S[] = []
  let size = 0
  for (const s of sections) {
    const len = s.span.end - s.span.start
    if (current.length > 0 && size + len > maxChars) {
      batches.push(current)
      current = []
      size = 0
    }
    current.push(s)
    size += len
  }
  if (current.length > 0) batches.push(current)
  return batches.filter((b) => b.some((s) => markdown.slice(s.span.start, s.span.end).trim()))
}

export function reconcileModelClaims<C extends StoredClaim, S extends { id: string; span: { start: number; end: number } }>(
  input: { markdown: string; sections: readonly S[]; claims: readonly C[]; modelClaims: readonly ModelClaim[] },
  hooks: ReconcileHooks<C, S>,
): ReconcileResult<C> {
  const { markdown } = input
  const makeId = hooks.makeId ?? ((n: number) => `k${n}`)
  const taken = new Set(input.claims.map((c) => c.id))
  const newId = (): string => {
    const id = nextNumberedId(taken, makeId)
    taken.add(id)
    return id
  }
  const byId = new Map(input.claims.map((c) => [c.id, c]))
  const result = new Map<string, C>()
  const added: string[] = []
  const matched: string[] = []
  const flagged: string[] = []
  const unanchored: string[] = []

  // confirmed claims are matched first, then the longer quote
  const ordered = [...input.modelClaims].sort((a, b) => Number(byId.get(b.matchesId ?? '')?.confirmed === true) - Number(byId.get(a.matchesId ?? '')?.confirmed === true) || b.quote.length - a.quote.length)
  // A stretch of text is one claim: a quote that overlaps one already taken is dropped, so the same sentence is never reported twice
  // (as itself and again inside a longer claim) and a multi-sentence claim is not also listed sentence by sentence.
  const takenSpans: { start: number; end: number }[] = []
  for (const mc of ordered) {
    const prev = mc.matchesId && !result.has(mc.matchesId) ? byId.get(mc.matchesId) : undefined
    // the occurrence nearest where the claim was; with no earlier claim, the first
    const pos = findNearest(markdown, mc.quote, prev?.position)
    if (pos === -1) {
      unanchored.push(mc.quote)
      continue
    }
    const section = sectionAt(input.sections, pos)
    if (!section) {
      unanchored.push(mc.quote)
      continue
    }
    if (takenSpans.some((t) => pos < t.end && t.start < pos + mc.quote.length)) continue
    takenSpans.push({ start: pos, end: pos + mc.quote.length })
    if (prev) {
      let claim: C = { ...prev, position: pos, sectionId: section.id }
      if (prev.quote !== mc.quote) claim = hooks.editText(claim, mc.quote)
      if (!prev.confirmed) claim = { ...claim, kind: mc.kind }
      if (mc.sure) {
        matched.push(prev.id)
        claim = { ...claim, needsRecheck: undefined }
      } else {
        flagged.push(prev.id)
        claim = { ...claim, needsRecheck: true }
      }
      result.set(prev.id, claim)
    } else {
      const id = newId()
      result.set(id, hooks.create({ id, section, quote: mc.quote, position: pos, kind: mc.kind }))
      added.push(id)
    }
  }

  const removed: C[] = []
  for (const prev of input.claims) {
    if (result.has(prev.id)) continue
    if (prev.confirmed) {
      result.set(prev.id, { ...prev, needsRecheck: true })
      flagged.push(prev.id)
    } else removed.push(prev)
  }

  const claims = [...result.values()].sort((a, b) => a.position - b.position)
  return { claims, added, matched, flagged, removed, unanchored }
}

/** The links without those that start or end at a record of `type` that is not in `liveIds`; the same object when nothing goes. Left in place, such a link fails an integrity check. */
export function dropLinksToMissing<M extends { links: readonly { from: { type: string; id: string }; to: { type: string; id: string } }[] }>(meta: M, type: string, liveIds: Iterable<string>): M {
  const live = new Set(liveIds)
  const gone = (end: { type: string; id: string }): boolean => end.type === type && !live.has(end.id)
  const links = meta.links.filter((l) => !gone(l.from) && !gone(l.to))
  return links.length === meta.links.length ? meta : { ...meta, links }
}
