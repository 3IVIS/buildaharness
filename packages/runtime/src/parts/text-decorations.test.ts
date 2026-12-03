import { describe, expect, it } from 'vitest'
import { sentenceAround } from './text-anchor'
import { describePieceAt, layerPieces, sentenceMarks } from './text-decorations'

const text = 'First one. The sky is blue and grass is green. Last.'
const q1 = 'sky is blue'
const q2 = 'grass is green'

describe('text decorations', () => {
  it('tints the whole sentence and shares one tint, in the worse tone, between two items', () => {
    const marks = sentenceMarks(text, [
      { id: 'a', position: text.indexOf(q1), quote: q1, tone: 'ok', status: 'supported' },
      { id: 'b', position: text.indexOf(q2), quote: q2, tone: 'bad', status: 'contradicted' },
    ], sentenceAround)
    expect(marks).toHaveLength(1)
    expect(marks[0]).toMatchObject({ claimId: 'a', tone: 'bad', status: 'contradicted' })
    expect(text.slice(marks[0].start, marks[0].end)).toContain('The sky is blue and grass is green.')
  })
  it('does not mark an item whose quote no longer stands at its place', () => {
    expect(sentenceMarks(text, [{ id: 'a', position: 0, quote: q1, tone: 'ok', status: 's' }], sentenceAround)).toEqual([])
  })
  it('layers marks, comments, suggestions and reviews into pieces that carry all that apply', () => {
    const pieces = layerPieces({ marks: [{ start: 0, end: 10, claimId: 'a', tone: 'look', status: 'none' }], comments: [{ id: 'c1', start: 5, end: 15 }], suggestions: [], reviews: [{ id: 's1', start: 12, end: 20 }] })
    expect(pieces.map((p) => [p.start, p.end])).toEqual([[0, 5], [5, 10], [10, 12], [12, 15], [15, 20]])
    expect(pieces[1]).toMatchObject({ tone: 'look', commentIds: ['c1'] })
    expect(describePieceAt(pieces, 6, (s) => `status ${s}`)).toBe('status none · 1 open comment')
    expect(describePieceAt(pieces, 25, (s) => s)).toBeUndefined()
  })
})
