import type { ArticleMeta } from './article-model.js'
import { nextCommentId, type WriterComment } from './writer-chat-state.js'
import { addTextComment, commentsOverlapping, refreshTextComments, type WordComment } from '@buildaharness/runtime'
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

/** Where the words are in the Markdown, looking past its marks (emphasis, code) and line breaks. */
function findWords(markdown: string, words: string): { start: number; end: number } | undefined {
  let plain = ''
  const at: number[] = []
  for (let i = 0; i < markdown.length; i++) {
    const ch = /\s/.test(markdown[i]) ? ' ' : markdown[i]
    if (ch === '*' || ch === '_' || ch === '`' || (ch === ' ' && plain.endsWith(' '))) continue
    plain += ch
    at.push(i)
  }
  const wanted = words.replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim()
  const found = wanted ? plain.indexOf(wanted) : -1
  return found < 0 ? undefined : { start: at[found], end: at[found + wanted.length - 1] + 1 }
}

/**
 * Adds the reviewers' comments from a Word file, each labelled W1, W2 and so on. A comment is tied to the words it was on when they can be
 * found in the article; otherwise it is kept without a place, quoting them.
 */
export function addReviewerComments(meta: ArticleMeta, markdown: string, comments: readonly WordComment[], now: string): ArticleMeta {
  let all: WriterComment[] = meta.comments
  comments.forEach((c, i) => {
    const place = c.quote ? findWords(markdown, c.quote) : undefined
    all = [...all, {
      id: nextCommentId(meta.id, all), articleId: meta.id, label: `W${i + 1}`, ...(c.author ? { reviewer: c.author } : {}),
      text: place || !c.quote ? c.text : `${c.text} (on “${c.quote}”)`, state: 'open', conflictsWith: [], origin: 'reviewer',
      ...(place ? { span: { ...place, quote: markdown.slice(place.start, place.end) } } : {}), capturedAt: now,
    } as WriterComment]
  })
  return { ...meta, comments: all }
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
