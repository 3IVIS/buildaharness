import { refreshAnchors } from './text-anchor'
import { textUnitAt, type TextRange } from './text-anchor'

/**
 * Part: comments on text. A comment keeps the quoted text; when the text changes it is found again by that quote, and if the text is gone the
 * comment is kept and marked outdated, never dropped. Generic over the app's comment type: the app supplies how a comment is built.
 */

export interface CommentSpan {
  start: number
  end: number
  quote: string
}
export interface SpannedComment {
  span?: CommentSpan
  outdated?: true | boolean
}

export type AddCommentResult<C> = { ok: true; comments: C[]; comment: C } | { ok: false; reason: string }

export interface AddCommentMessages {
  empty: string
  nothingThere: string
}
export const DEFAULT_COMMENT_MESSAGES: AddCommentMessages = { empty: 'A comment needs some text.', nothingThere: 'Click in the text, or highlight what the comment is about.' }

/** Adds an open comment on the unit (selection or sentence) at the range. `make` builds the app's comment from the trimmed text and the span. */
export function addTextComment<C>(comments: readonly C[], markdown: string, range: TextRange, text: string, make: (body: string, span: CommentSpan) => C, messages: AddCommentMessages = DEFAULT_COMMENT_MESSAGES): AddCommentResult<C> {
  const body = text.trim()
  if (!body) return { ok: false, reason: messages.empty }
  const unit = textUnitAt(markdown, range.start, range.end)
  if (!unit) return { ok: false, reason: messages.nothingThere }
  const comment = make(body, { start: unit.start, end: unit.end, quote: unit.quote })
  return { ok: true, comment, comments: [...comments, comment] }
}

/** Comments whose text overlaps the range. Comments with no span (they came from elsewhere) are not here. */
export function commentsOverlapping<C extends SpannedComment>(comments: readonly C[], range: TextRange): C[] {
  return comments.filter((c) => c.span && !c.outdated && c.span.start < range.end && c.span.end > range.start)
}

/** Follows each comment's text through an edit; a comment whose text is gone is marked outdated and keeps its words. Same array when nothing has a span. */
export function refreshTextComments<C extends SpannedComment>(comments: readonly C[], markdown: string): C[] {
  if (!comments.some((c) => c.span)) return comments as C[]
  return refreshAnchors(comments, markdown, {
    rules: ['exact'],
    anchorOf: (c) => (c.span ? { quote: c.span.quote, start: c.span.start } : undefined),
    settle: (c, now) => {
      if (!c.span) return c
      if (!now.found) return c.outdated ? c : { ...c, outdated: true }
      return now.start === c.span.start && !c.outdated ? c : { ...c, outdated: undefined, span: { ...c.span, start: now.start, end: now.start + c.span.quote.length } }
    },
  })
}
