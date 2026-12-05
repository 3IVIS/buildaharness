import { describe, it, expect } from 'vitest'
import { contextAround, findNearest, findTolerant, findWithContext, locateAnchor, refreshAnchors, sentenceAround, textUnitAt } from './text-anchor'

describe('text anchor', () => {
  it('finds the occurrence nearest the hint, the first on a tie, and -1 when absent or empty', () => {
    const t = 'ab cd ab cd ab'
    expect(findNearest(t, 'ab', 0)).toBe(0)
    expect(findNearest(t, 'ab', 7)).toBe(6)
    expect(findNearest(t, 'ab', 100)).toBe(12)
    expect(findNearest(t, 'zz', 0)).toBe(-1)
    expect(findNearest(t, '', 0)).toBe(-1)
    expect(findNearest('x ab ab y', 'ab', 5)).toBe(5)
  })

  it('finds a quote whose white space changed, never an empty quote', () => {
    expect(findTolerant('The p99\nwas   18 ms.', 'p99 was 18 ms', 0)).toEqual({ start: 4, end: 19 })
    expect(findTolerant('The p99was 18 ms.', 'p99 was 18 ms', 0)).toBeUndefined()
    expect(findTolerant('abc', '   ', 0)).toBeUndefined()
    expect(findTolerant('a b ... a\nb', 'a b', 9)).toEqual({ start: 8, end: 11 })
  })

  it('tells equal passages apart by what surrounds them', () => {
    const before = 'First: the rate is 5 per cent. Second: the rate is 5 per cent.'
    const anchor = { quote: 'the rate is 5 per cent', start: 7, ...contextAround(before, { start: 39, end: 61 }, 8) }
    // the anchor remembers the second passage even though its old start is 7
    expect(findWithContext(before, anchor)).toBe(39)
    expect(locateAnchor(before, anchor)).toMatchObject({ found: true, start: 39, how: 'context' })
    expect(locateAnchor(before, anchor, ['exact'])).toMatchObject({ found: true, start: 7, how: 'exact' })
    expect(findWithContext(before, { quote: 'x', start: 0 })).toBeUndefined()
  })

  it('locates by rule and reports gone', () => {
    expect(locateAnchor('a  b', { quote: 'a b', start: 0 })).toMatchObject({ found: true, how: 'tolerant', start: 0, end: 4 })
    expect(locateAnchor('a  b', { quote: 'a b', start: 0 }, ['exact'])).toEqual({ found: false })
    expect(locateAnchor('nothing', { quote: 'a b', start: 0 })).toEqual({ found: false })
  })

  it('refreshes every item, keeping the gone ones through settle', () => {
    const items = [{ q: 'cat', s: 0 }, { q: 'dog', s: 4 }, { q: 'none' }]
    const out = refreshAnchors(items, 'xx cat y', {
      anchorOf: (i) => (i.s === undefined ? undefined : { quote: i.q, start: i.s }),
      settle: (i, now) => ({ ...i, s: now.found ? now.start : -1 }),
    })
    expect(out).toEqual([{ q: 'cat', s: 3 }, { q: 'dog', s: -1 }, { q: 'none' }])
    expect(out[2]).toBe(items[2])
  })

  it('finds sentences and text units', () => {
    const t = '- It is quick. Memory is 40 MB.\n\n# Head\n\nNext one.'
    expect(t.slice(sentenceAround(t, 20, 22).start, sentenceAround(t, 20, 22).end)).toBe('Memory is 40 MB.')
    expect(textUnitAt(t, 20)?.quote).toBe('Memory is 40 MB.')
    expect(textUnitAt(t, 35)?.quote).toBe('# Head')
    expect(textUnitAt(t, 2, 6)?.quote).toBe('It i')
    expect(textUnitAt('   ', 1)).toBeUndefined()
  })
})
