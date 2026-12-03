import type { ArticleMeta } from './article-model.js'
import { nextCommentId, type WriterComment } from './writer-chat-state.js'
import { addTextComment, commentsOverlapping, refreshTextComments } from '@buildaharness/runtime'
import { type TextRange } from './article-source-links.js'

/**
 * Comments the writer makes on text: highlight a phrase, a sentence, a paragraph or a section, and type. The comment keeps the quoted text; when
 * the article changes it is found again by that quote, and if the text is gone the comment is kept and marked as outdated, never dropped.
 * The logic is the shared `text_comments` part; this file builds Write's own comment record.
 */

export type CommentResult = { ok: true; meta: ArticleMeta; comment: WriterComment } | { ok: false; reason: string }

export function addCommentOnText(meta: ArticleMeta, markdown: string, range: TextRange, text: string, now: string): CommentResult {
  const r = addTextComment<WriterComment>(meta.comments, markdown, range, text, (body, span) => ({ id: nextCommentId(meta.id, meta.comments), articleId: meta.id, text: body, state: 'open', conflictsWith: [], origin: 'writer', span, capturedAt: now }))
  return r.ok ? { ok: true, comment: r.comment, meta: { ...meta, comments: r.comments } } : r
}

/** Comments whose text overlaps the range. Comments that arrived from chat have no text of their own and are not here. */
export function commentsInRange(meta: ArticleMeta, range: TextRange): WriterComment[] {
  return commentsOverlapping(meta.comments, range)
}

/** Follows each comment's text through an edit; a comment whose text is gone is marked outdated (and keeps its words). */
export function refreshComments(meta: ArticleMeta, markdown: string): ArticleMeta {
  if (!meta.comments.some((c) => c.span)) return meta
  return { ...meta, comments: refreshTextComments(meta.comments, markdown) }
}
