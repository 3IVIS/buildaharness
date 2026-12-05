import { describe, expect, it } from 'vitest'
import { bestScoring, lookupOwn, pickByKeywords, pickIfConfident, scoreByKeywords } from './keyword-pick'

const TABLE = { a: ['plan', 'trip'], b: ['write', 'plan'], c: ['zzz'] }

describe('keyword pick', () => {
  it('counts hits in the lower-cased text, in table order', () => {
    expect(scoreByKeywords('Plan a TRIP', TABLE)).toEqual({ a: 2, b: 1, c: 0 })
    expect(scoreByKeywords('Plan a TRIP', TABLE, false)).toEqual({ a: 0, b: 0, c: 0 })
  })
  it('breaks a tie by the first name', () => {
    expect(bestScoring({ x: 1, y: 1, z: 0 })).toEqual(['x', 1])
    expect(pickIfConfident('write', TABLE)).toBe('b')
  })
  it('falls back, or says null, on zero hits', () => {
    expect(pickByKeywords('nothing', TABLE, 'dflt')).toBe('dflt')
    expect(pickIfConfident('nothing', TABLE)).toBeNull()
    expect(pickByKeywords('plan', TABLE, 'dflt', false)).toBe('dflt')
  })
  it('looks up own names only', () => {
    expect(lookupOwn({ k: 1 }, 'k', (n) => n)).toBe(1)
    expect(() => lookupOwn({ k: 1 }, 'constructor', (n) => `Unknown "${n}"`)).toThrow('Unknown "constructor"')
  })
})
