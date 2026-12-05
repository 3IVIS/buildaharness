// What a page shows inside a text, as pieces of the text with what applies to each. Pure: no data of any app, no rendering.

/** The tone of a mark, from fine to worst: ok, tried, look, bad. */
export type MarkTone = 'ok' | 'tried' | 'look' | 'bad'

const WORSE: Record<MarkTone, number> = { ok: 0, tried: 1, look: 2, bad: 3 }

/** One item to tint: where its quote stands in the text, its tone and the status the person is shown. The app works tone and status out from its own rules. */
export interface MarkInput {
  id: string
  position: number
  quote: string
  tone: MarkTone
  status: string
}

export interface TextMark {
  /** The sentence the tint covers. */
  start: number
  end: number
  claimId: string
  tone: MarkTone
  status: string
}

/**
 * The sentence tints: an item is marked only where its quote still stands at its position in the text on screen, so text typed since
 * the last save never gets a tint in the wrong place. The tint covers the whole sentence that holds the item; two items in one sentence
 * share one tint, in the worse tone. Marks never overlap. `sentenceOf` finds the sentence around a range.
 */
export function sentenceMarks(markdown: string, items: readonly MarkInput[], sentenceOf: (text: string, start: number, end: number) => { start: number; end: number }): TextMark[] {
  const marks: TextMark[] = []
  for (const c of [...items].sort((a, b) => a.position - b.position)) {
    const end = c.position + c.quote.length
    if (c.quote.length === 0 || markdown.slice(c.position, end) !== c.quote) continue
    const sentence = sentenceOf(markdown, c.position, end)
    const prev = marks[marks.length - 1]
    if (prev && sentence.start < prev.end) {
      prev.end = Math.max(prev.end, sentence.end)
      if (WORSE[c.tone] > WORSE[prev.tone]) { prev.tone = c.tone; prev.status = c.status }
      continue
    }
    marks.push({ start: sentence.start, end: sentence.end, claimId: c.id, tone: c.tone, status: c.status })
  }
  return marks
}

export interface TextPiece {
  start: number
  end: number
  /** The worst tone over this piece, when it is inside a mark. */
  tone?: MarkTone
  claimId?: string
  claimStatus?: string
  commentIds: string[]
  suggestionIds: string[]
  reviewSectionId?: string
}

interface Range {
  start: number
  end: number
}

/** The pieces of the text where something applies: a tint, an open comment, a pending suggestion or a section that needs review. Where several overlap, the piece carries all of them. */
export function layerPieces(layers: { marks: readonly TextMark[]; comments: readonly (Range & { id: string })[]; suggestions: readonly (Range & { id: string })[]; reviews: readonly (Range & { id: string })[] }): TextPiece[] {
  const { marks, comments, suggestions, reviews } = layers
  const cuts = new Set<number>()
  for (const r of [...marks, ...comments, ...suggestions, ...reviews]) { cuts.add(r.start); cuts.add(r.end) }
  const points = [...cuts].sort((a, b) => a - b)
  const pieces: TextPiece[] = []
  for (let i = 0; i + 1 < points.length; i++) {
    const [start, end] = [points[i], points[i + 1]]
    const inside = (r: Range): boolean => r.start <= start && r.end >= end
    const claim = marks.filter(inside).sort((a, b) => WORSE[b.tone] - WORSE[a.tone])[0]
    const commentIds = comments.filter(inside).map((c) => c.id)
    const suggestionIds = suggestions.filter(inside).map((s) => s.id)
    const review = reviews.find(inside)
    if (!claim && commentIds.length === 0 && suggestionIds.length === 0 && !review) continue
    pieces.push({ start, end, tone: claim?.tone, claimId: claim?.claimId, claimStatus: claim?.status, commentIds, suggestionIds, reviewSectionId: review?.id })
  }
  return pieces
}

/** The piece at a position (or ending there) with the words for it; undefined when nothing applies. The app supplies the words for a mark's status. */
export function describePieceAt(pieces: readonly TextPiece[], position: number, statusWords: (status: string) => string): string | undefined {
  const p = pieces.find((x) => x.start <= position && position < x.end) ?? pieces.find((x) => x.end === position)
  if (!p) return undefined
  const parts = [
    p.claimStatus && statusWords(p.claimStatus),
    p.commentIds.length > 0 && `${p.commentIds.length} open comment${p.commentIds.length === 1 ? '' : 's'}`,
    p.suggestionIds.length > 0 && `${p.suggestionIds.length} suggested change${p.suggestionIds.length === 1 ? '' : 's'}`,
    p.reviewSectionId && 'this section needs review',
  ].filter(Boolean)
  return parts.length > 0 ? parts.join(' · ') : undefined
}
