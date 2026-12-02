import { acceptProposal, proposeReplacement, refreshProposals, rejectProposal, type ProposalMessages } from '@buildaharness/runtime'
import type { ArticleMeta, Suggestion } from './article-model.js'

/**
 * Suggested changes (T9). A suggestion never touches the Markdown until the writer accepts it. It stores the exact
 * quoted text it replaces; if that text is no longer where it was (or at all), the suggestion is stale and cannot be
 * accepted as it stands. All functions are pure.
 */

export type SuggestionResult = { ok: true; meta: ArticleMeta; markdown: string } | { ok: false; reason: string }

/** The words Write says; the part's defaults are neutral. */
const MESSAGES: ProposalMessages = {
  noQuote: 'A suggestion needs the text it replaces.',
  quoteNotFound: 'The text to replace is not in the article.',
  unknown: (id) => `No suggestion ${id}.`,
  notPending: (id, state) => `Suggestion ${id} is ${state}, not pending.`,
  changed: 'The text this suggestion replaces has changed, so it can no longer be applied as it stands.',
}

export function proposeSuggestion(
  meta: ArticleMeta,
  markdown: string,
  input: { quote: string; replacement: string; reason: string; by: 'assistant' | 'writer'; now: string; model?: string; ideaIds?: string[]; commentIds?: string[]; sectionIds?: string[]; /** Look for the quote from here on, so the first of several equal passages is not always the one meant. */ from?: number },
): SuggestionResult {
  const r = proposeReplacement<Suggestion>(meta.suggestions, markdown, {
    quote: input.quote, replacement: input.replacement, from: input.from, idPrefix: 'sg', messages: MESSAGES,
    // the key order is the stored order: id, span, replacement, reason, proposedBy, model, ideaIds, commentIds, sectionIds, state, createdAt
    make: (b) => ({ id: b.id, span: b.span, replacement: b.replacement, reason: input.reason, proposedBy: input.by, ...(input.model ? { model: input.model } : {}), ...(input.ideaIds && input.ideaIds.length > 0 ? { ideaIds: input.ideaIds } : {}), ...(input.commentIds && input.commentIds.length > 0 ? { commentIds: input.commentIds } : {}), ...(input.sectionIds && input.sectionIds.length > 0 ? { sectionIds: input.sectionIds } : {}), state: 'pending', createdAt: input.now }),
  })
  if (!r.ok) return { ok: false, reason: r.reason }
  return { ok: true, markdown, meta: { ...meta, suggestions: r.list } }
}

/** Marks pending suggestions stale when their quoted text no longer exists; refreshes the span of those that moved. */
export function refreshSuggestions(meta: ArticleMeta, markdown: string): ArticleMeta {
  return { ...meta, suggestions: refreshProposals(meta.suggestions, markdown) }
}

/** Accepts a pending suggestion, optionally with the writer's own replacement text. Returns the new Markdown. */
export function acceptSuggestion(meta: ArticleMeta, markdown: string, id: string, edited?: string): SuggestionResult {
  const r = acceptProposal(meta.suggestions, markdown, id, edited, MESSAGES)
  if (!r.ok) return { ok: false, reason: r.reason }
  const { accepted: s, at } = r
  const sectionId = [...meta.sections].filter((sec) => at >= sec.span.start && at < sec.span.end).sort((a, b) => b.span.start - a.span.start)[0]?.id
  const ideas = (meta.ideas ?? []).map((i) => (s.ideaIds?.includes(i.id) ? { ...i, state: 'used' as const, usedIn: sectionId ?? i.usedIn } : i))
  // What the suggestion was written to fix is closed by the writer accepting it: comments are addressed, sections are no longer flagged.
  const comments = meta.comments.map((c) => (s.commentIds?.includes(c.id) && c.state === 'open' ? { ...c, state: 'addressed' as const, suggestionId: s.id } : c))
  const sections = meta.sections.map((sec) => (s.sectionIds?.includes(sec.id) && sec.review.state === 'needs_review' ? { ...sec, review: { state: 'clean' as const, setBy: 'writer' as const } } : sec))
  return { ok: true, markdown: r.text, meta: { ...meta, suggestions: r.list, ideas, comments, sections } }
}

export function rejectSuggestion(meta: ArticleMeta, id: string): SuggestionResult & { ok: boolean } {
  const r = rejectProposal(meta.suggestions, id, MESSAGES)
  if (!r.ok) return { ok: false, reason: r.reason }
  return { ok: true, markdown: '', meta: { ...meta, suggestions: r.list } }
}
