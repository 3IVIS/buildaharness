import { describe, expect, it } from 'vitest'
import { lookupOwn } from './keyword-pick'

describe('lookupOwn', () => {
  it('looks up own names only', () => {
    expect(lookupOwn({ k: 1 }, 'k', (n) => n)).toBe(1)
    expect(() => lookupOwn({ k: 1 }, 'constructor', (n) => `Unknown "${n}"`)).toThrow('Unknown "constructor"')
  })
})
