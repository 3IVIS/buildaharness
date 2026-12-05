// Proposed replacements of quoted text. Nothing changes the text until a proposal is accepted, and a proposal whose quoted text is no
// longer where it was cannot be accepted as it stands. Pure: the list and the text go in, the new list and text come out.
import { canonicalJson, sha256Hex } from './canonical'
import { findNearest } from './text-anchor'

export type ProposalState = 'pending' | 'accepted' | 'rejected' | 'edited_accepted' | 'stale'

/** What a proposal must have; an app's own type adds what it likes. */
export interface Proposal {
  id: string
  span: { start: number; end: number; quote: string }
  replacement: string
  state: ProposalState
}

/** Words the part says to the person; an app replaces any of them. */
export interface ProposalMessages {
  noQuote: string
  quoteNotFound: string
  unknown: (id: string) => string
  notPending: (id: string, state: ProposalState) => string
  changed: string
}

export const DEFAULT_PROPOSAL_MESSAGES: ProposalMessages = {
  noQuote: 'A proposal needs the text it replaces.',
  quoteNotFound: 'The text to replace is not in the text.',
  unknown: (id) => `No proposal ${id}.`,
  notPending: (id, state) => `Proposal ${id} is ${state}, not pending.`,
  changed: 'The text this proposal replaces has changed, so it can no longer be applied as it stands.',
}

export type ProposalStatus = 'ok' | 'stale' | 'not_pending' | 'unknown' | 'invalid'

export type ProposeResult<P> = { ok: true; list: P[]; proposal: P } | { ok: false; status: 'invalid'; reason: string }

/** The next id: the prefix and the first number above the list's length that no proposal uses. */
export function nextProposalId(list: readonly { id: string }[], prefix: string): string {
  let n = list.length + 1
  while (list.some((p) => p.id === `${prefix}${n}`)) n++
  return `${prefix}${n}`
}

/**
 * Records a pending proposal for a quote found in the text, without changing the text. `from` makes the search start there, so the first of
 * several equal passages is not always the one meant. `make` builds the app's own proposal from the span, the id and the state `pending`.
 */
export function proposeReplacement<P extends Proposal>(
  list: readonly P[],
  text: string,
  input: { quote: string; replacement: string; from?: number; idPrefix: string; make: (base: Proposal) => P; messages?: Partial<ProposalMessages> },
): ProposeResult<P> {
  const m = { ...DEFAULT_PROPOSAL_MESSAGES, ...input.messages }
  if (!input.quote) return { ok: false, status: 'invalid', reason: m.noQuote }
  const start = text.indexOf(input.quote, input.from)
  if (start === -1) return { ok: false, status: 'invalid', reason: m.quoteNotFound }
  const proposal = input.make({ id: nextProposalId(list, input.idPrefix), span: { start, end: start + input.quote.length, quote: input.quote }, replacement: input.replacement, state: 'pending' })
  return { ok: true, list: [...list, proposal], proposal }
}

/** Pending proposals whose quoted text is gone become stale (kept, not dropped); ones whose text moved are given the new span. Others are untouched. */
export function refreshProposals<P extends Proposal>(list: readonly P[], text: string): P[] {
  return list.map((p) => {
    if (p.state !== 'pending') return p
    const at = findNearest(text, p.span.quote, p.span.start)
    if (at === -1) return { ...p, state: 'stale' as const }
    return at === p.span.start ? p : { ...p, span: { ...p.span, start: at, end: at + p.span.quote.length } }
  })
}

export type AcceptResult<P> =
  | { ok: true; text: string; list: P[]; accepted: P; /** Where the replaced quote was in the text just now. */ at: number }
  | { ok: false; status: 'unknown' | 'not_pending' | 'stale'; reason: string }

/**
 * Accepts a pending proposal, with the person's own replacement when `edited` is given (an edit that equals the proposal is plain
 * accepted). The quote must still be in the text, found nearest to where it was. Other pending proposals after it shift with the text, and
 * ones that overlapped it go stale. The app does its own follow-up (closing a comment, marking an idea used) from `accepted` and `at`.
 */
export function acceptProposal<P extends Proposal>(list: readonly P[], text: string, id: string, edited?: string, messages?: Partial<ProposalMessages>): AcceptResult<P> {
  const m = { ...DEFAULT_PROPOSAL_MESSAGES, ...messages }
  const p = list.find((x) => x.id === id)
  if (!p) return { ok: false, status: 'unknown', reason: m.unknown(id) }
  if (p.state !== 'pending') return { ok: false, status: 'not_pending', reason: m.notPending(id, p.state) }
  const at = findNearest(text, p.span.quote, p.span.start)
  if (at === -1) return { ok: false, status: 'stale', reason: m.changed }
  const replacement = edited ?? p.replacement
  const next = text.slice(0, at) + replacement + text.slice(at + p.span.quote.length)
  const state = edited !== undefined && edited !== p.replacement ? ('edited_accepted' as const) : ('accepted' as const)
  const delta = replacement.length - p.span.quote.length
  const quoteEnd = at + p.span.quote.length
  let accepted = p
  const out = list.map((x) => {
    if (x.id === id) {
      accepted = { ...x, state, replacement, span: { ...x.span, start: at, end: at + replacement.length } }
      return accepted
    }
    if (x.state !== 'pending') return x
    const overlaps = x.span.start < quoteEnd && x.span.end > at
    if (overlaps) return { ...x, state: 'stale' as const }
    return x.span.start >= quoteEnd ? { ...x, span: { ...x.span, start: x.span.start + delta, end: x.span.end + delta } } : x
  })
  return { ok: true, text: next, list: out, accepted, at }
}

export type ProposalChangeResult<P> = { ok: true; list: P[] } | { ok: false; status: 'unknown' | 'not_pending'; reason: string }

/** Marks a pending proposal rejected. The text is never touched. */
export function rejectProposal<P extends Proposal>(list: readonly P[], id: string, messages?: Partial<ProposalMessages>): ProposalChangeResult<P> {
  const m = { ...DEFAULT_PROPOSAL_MESSAGES, ...messages }
  const p = list.find((x) => x.id === id)
  if (!p) return { ok: false, status: 'unknown', reason: m.unknown(id) }
  if (p.state !== 'pending') return { ok: false, status: 'not_pending', reason: m.notPending(id, p.state) }
  return { ok: true, list: list.map((x) => (x.id === id ? { ...x, state: 'rejected' as const } : x)) }
}

/** Changes the replacement of a pending proposal. This is the first of the two steps of an edited accept: the proposal is then shown again and accepted as it now stands. */
export function editProposal<P extends Proposal>(list: readonly P[], id: string, replacement: string, messages?: Partial<ProposalMessages>): ProposalChangeResult<P> {
  const m = { ...DEFAULT_PROPOSAL_MESSAGES, ...messages }
  const p = list.find((x) => x.id === id)
  if (!p) return { ok: false, status: 'unknown', reason: m.unknown(id) }
  if (p.state !== 'pending') return { ok: false, status: 'not_pending', reason: m.notPending(id, p.state) }
  return { ok: true, list: list.map((x) => (x.id === id ? { ...x, replacement } : x)) }
}

/**
 * Marks pending proposals older than `ttlMs` as stale (expired), keeping them. `createdAt` is read from each by `createdOf` (an ISO
 * time); a proposal without one never expires.
 */
export function expireProposals<P extends Proposal>(list: readonly P[], now: number, ttlMs: number, createdOf: (p: P) => string | undefined): P[] {
  return list.map((p) => {
    if (p.state !== 'pending') return p
    const created = createdOf(p)
    const t = created ? Date.parse(created) : NaN
    return Number.isFinite(t) && now - t > ttlMs ? { ...p, state: 'stale' as const } : p
  })
}

/** A hash of what the person is asked to approve: the quote, the replacement and the text at the span now. Equal when and only when nothing they saw has changed. */
export async function proposalFingerprint(p: Proposal, text: string): Promise<string> {
  return sha256Hex(canonicalJson({ quote: p.span.quote, replacement: p.replacement, here: text.slice(p.span.start, p.span.end) }))
}
