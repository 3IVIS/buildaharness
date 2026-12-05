import { describe, expect, it } from 'vitest'
import { clipItemLabel, issueCount, pickCheckTargets, renderIssueLines, spanTouches } from './issue-batches'

describe('issue batches', () => {
  it('clips a label', () => {
    expect(clipItemLabel('abcdef', 3)).toBe('abc…')
    expect(clipItemLabel('abc', 3)).toBe('abc')
  })
  it('counts items and items that need a choice', () => {
    expect(issueCount([{ title: 'a', items: [{ label: 'x' }], needsYourChoice: [{ label: 'y' }, { label: 'z' }] }, { title: 'b', items: [] }])).toBe(3)
  })
  it('tests a span against a range, an empty range being one character wide', () => {
    expect(spanTouches({ start: 5, end: 5 }, { start: 3, end: 6 })).toBe(true)
    expect(spanTouches({ start: 5, end: 5 }, { start: 6, end: 8 })).toBe(false)
    expect(spanTouches({ start: 0, end: 3 }, { start: 3, end: 4 })).toBe(false)
    expect(spanTouches({ start: 0, end: 3 }, { start: 3, end: 3 })).toBe(false)
  })
  it('says the batches, with the limit, the rest and the choices', () => {
    const batch = { title: 'Claims', items: [{ label: 'a', detail: 'why' }, { label: 'b' }, { label: 'c' }], needsYourChoice: [{ label: 'n', detail: 'd' }] }
    expect(renderIssueLines([batch, { title: 'empty', items: [] }], 'needs: ', 2)).toBe('Claims (4):\n- a — why\n- b\n- … and 1 more that are open but not listed here\n- needs: n — d')
    expect(renderIssueLines([], 'x')).toBe('')
  })
  it('picks factual unbacked claims in text order up to the limit, named ones even when backed', () => {
    const c = (id: string, position: number, kind = 'factual') => ({ id, kind, position })
    const claims = [c('c3', 30), c('c1', 10), c('c2', 20), c('o', 5, 'opinion')]
    const backed = (x: { id: string }) => x.id === 'c1'
    expect(pickCheckTargets(claims, undefined, 1, backed)).toEqual({ ids: ['c2'], leftOver: 1 })
    expect(pickCheckTargets(claims, ['c1', 'o'], 5, backed)).toEqual({ ids: ['c1'], leftOver: 0 })
  })
})
