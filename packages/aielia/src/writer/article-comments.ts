import type { ArticleMeta } from './article-model.js'
import { nextCommentId, type WriterComment } from './writer-chat-state.js'
import { refreshAnchors } from '@buildaharness/runtime'
import { textUnitAt, type TextRange } from './article-source-links.js'

/**
 * Comments the writer makes on text: highlight a phrase, a sentence, a paragraph or a section, and type. The comment keeps the quoted text; when
 * the article changes it is found again by that quote, and if the text is gone the comment is kept and marked as outdated, never dropped.
 */

export type CommentResult = { ok: true; meta: ArticleMeta; comment: WriterComment } | { ok: false; reason: string }


export function addCommentOnText(meta: ArticleMeta, markdown: string, range: TextRange, text: string, now: string): CommentResult {
  const body = text.trim()
  if (!body) return { ok: false, reason: 'A comment needs some text.' }
  const unit = textUnitAt(markdown, range.start, range.end)
  if (!unit) return { ok: false, reason: 'Click in the text, or highlight what the comment is about.' }
  const comment: WriterComment = { id: nextCommentId(meta.id, meta.comments), articleId: meta.id, text: body, state: 'open', conflictsWith: [], origin: 'writer', span: { start: unit.start, end: unit.end, quote: unit.quote }, capturedAt: now }
  return { ok: true, comment, meta: { ...meta, comments: [...meta.comments, comment] } }
}

/** Comments whose text overlaps the range. Comments that arrived from chat have no text of their own and are not here. */
export function commentsInRange(meta: ArticleMeta, range: TextRange): WriterComment[] {
  return meta.comments.filter((c) => c.span && !c.outdated && c.span.start < range.end && c.span.end > range.start)
}

/** Follows each comment's text through an edit; a comment whose text is gone is marked outdated (and keeps its words). */
export function refreshComments(meta: ArticleMeta, markdown: string): ArticleMeta {
  if (!meta.comments.some((c) => c.span)) return meta
  const comments = refreshAnchors(meta.comments, markdown, {
    rules: ['exact'],
    anchorOf: (c) => (c.span ? { quote: c.span.quote, start: c.span.start } : undefined),
    settle: (c, now) => {
      if (!c.span) return c
      if (!now.found) return c.outdated ? c : { ...c, outdated: true }
      return now.start === c.span.start && !c.outdated ? c : { ...c, outdated: undefined, span: { ...c.span, start: now.start, end: now.start + c.span.quote.length } }
    },
  })
  return { ...meta, comments }
}
