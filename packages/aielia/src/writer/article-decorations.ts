import type { ArticleMeta } from './article-model.js'
import { describePieceAt, layerPieces, type TextPiece } from '@buildaharness/runtime'
import { claimMarks } from './article-marks.js'

/**
 * Everything the page shows inside the text, as pieces of the text with what applies to each: the tint of a claim's sentence (green, orange or
 * red), a dotted underline where an open comment sits, a dashed underline where a suggested change would go, and a mark on a heading whose section
 * needs review. Only styling that does not move the text is possible (the marks are drawn on a copy behind the text area), so detail is not shown
 * here: the box under the text and the line "Here:" say what is at the cursor. Pure; a decoration is drawn only where the stored text still
 * stands at the stored place, so text typed since the last save never gets a mark in the wrong place.
 */

export type { TextPiece } from '@buildaharness/runtime'

interface Range {
  start: number
  end: number
}

export function textPieces(meta: ArticleMeta, markdown: string): TextPiece[] {
  const marks = claimMarks(meta, markdown)
  const comments = meta.comments.filter((c) => c.state === 'open' && c.span && !c.outdated && markdown.slice(c.span.start, c.span.end) === c.span.quote && c.span.end > c.span.start).map((c) => ({ id: c.id, ...(c.span as Range) }))
  const suggestions = meta.suggestions.filter((s) => s.state === 'pending' && s.span.end > s.span.start && markdown.slice(s.span.start, s.span.end) === s.span.quote).map((s) => ({ id: s.id, start: s.span.start, end: s.span.end }))
  const reviews: (Range & { id: string })[] = []
  for (const sec of meta.sections) {
    if (sec.review.state !== 'needs_review' || sec.level === 0) continue
    const lineEnd = markdown.indexOf('\n', sec.span.start)
    const end = lineEnd === -1 ? markdown.length : lineEnd
    if (markdown[sec.span.start] === '#' && markdown.slice(sec.span.start, end).includes(sec.heading.trim()) && end > sec.span.start) reviews.push({ start: sec.span.start, end, id: sec.id })
  }
  return layerPieces({ marks, comments, suggestions, reviews })
}

const STATUS_WORDS: Record<string, string> = {
  supported: 'backed by its source',
  partly_supported: 'only partly backed',
  not_supported: 'not backed by its source',
  contradicted: 'contradicted by a source',
  none: 'needs a source',
  none_found: 'searched for, no source found',
  attached: 'has a source, not checked',
  not_checked: 'not checked yet',
  stale: 'its source changed, check again',
}

/** What applies at one place in the text, in a short line the page shows under it; undefined when nothing does. */
export function describeAt(pieces: readonly TextPiece[], position: number): string | undefined {
  return describePieceAt(pieces, position, (status) => STATUS_WORDS[status] ?? status.replace('_', ' '))
}
