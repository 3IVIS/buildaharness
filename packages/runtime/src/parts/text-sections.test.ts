import { describe, expect, it } from 'vitest'
import { nextSectionId, reconcileHeadingSections, titleFromSections, type HeadingSection } from './text-sections'

const fresh = { state: 'clean' }
const sec = (id: string, heading: string, level: number, order: number, review: unknown = fresh): HeadingSection => ({ id, heading, level, order, span: { start: 0, end: 0 }, review })

describe('reconcileHeadingSections', () => {
  it('numbers a text with no earlier sections and gives each the fresh review and its parent', () => {
    const r = reconcileHeadingSections<HeadingSection>([], '# A\nx\n## B\ny\n## C\n', { freshReview: fresh })
    expect(r.sections.map((s) => [s.id, s.heading, s.level, s.parentId])).toEqual([['s1', 'A', 1, undefined], ['s2', 'B', 2, 's1'], ['s3', 'C', 2, 's1']])
    expect(r.created).toEqual(['s1', 's2', 's3'])
  })

  it('keeps the id of an unchanged heading and of the one heading renamed, with its review and purpose', () => {
    const prev = [{ ...sec('s1', 'A', 1, 0), purpose: 'why' }, sec('s2', 'B', 2, 1, { state: 'needs_review' })]
    const r = reconcileHeadingSections<HeadingSection>(prev, '# A\n## Bee\n', { freshReview: fresh })
    expect(r.sections.map((s) => s.id)).toEqual(['s1', 's2'])
    expect(r.sections[0]?.purpose).toBe('why')
    expect(r.sections[1]?.review).toEqual({ state: 'needs_review' })
    expect(r.kept).toEqual([{ id: 's1' }, { id: 's2', renamedFrom: 'B' }])
  })

  it('does not pair two changed headings: new ids, the old ones reported as removed', () => {
    const prev = [sec('s1', 'A', 1, 0), sec('s2', 'B', 1, 1)]
    const r = reconcileHeadingSections<HeadingSection>(prev, '# X\n# Y\n', { freshReview: fresh })
    expect(r.sections.map((s) => s.id)).toEqual(['s3', 's4'])
    expect(r.removed.map((s) => s.id)).toEqual(['s1', 's2'])
  })

  it('takes the app\'s way of making ids', () => {
    expect(reconcileHeadingSections<HeadingSection>([], '# A\n', { freshReview: fresh, newId: () => 'sec-x' }).sections[0]?.id).toBe('sec-x')
    expect(nextSectionId(new Set(['s1', 's3']))).toBe('s4')
    expect(titleFromSections([{ heading: ' ', level: 1 }, { heading: ' Real ', level: 1 }])).toBe('Real')
  })
})
