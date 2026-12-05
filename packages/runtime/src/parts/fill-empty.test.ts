import { describe, expect, it } from 'vitest'
import { fillEmptyFields, hasWords, readText, shouldFillFrom } from './fill-empty'

describe('fill empty', () => {
  it('fills only what is empty and says what it filled', () => {
    const r = fillEmptyFields({ tone: 'dry', audience: '  ' }, { tone: 'warm', audience: ' devs ', purpose: 5, length: 'x' }, ['audience', 'purpose', 'tone', 'length'])
    expect(r.value).toEqual({ tone: 'dry', audience: 'devs', length: 'x' })
    expect(r.filled).toEqual(['audience', 'length'])
  })
  it('reads text and counts words', () => {
    expect(readText(' a ')).toBe('a')
    expect(readText(3)).toBe('')
    expect(hasWords('a b c', 3)).toBe(true)
    expect(shouldFillFrom({ anySet: true }, 'a b c', 1)).toBe(false)
    expect(shouldFillFrom({ anySet: false }, 'a', 2)).toBe(false)
  })
})
