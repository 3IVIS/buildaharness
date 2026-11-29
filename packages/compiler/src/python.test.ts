import { describe, it, expect } from 'vitest'
import { lookup, repr } from './python'

describe('writing values as Python does', () => {
  it('escapes what Python calls unprintable, and keeps other letters', () => {
    expect(repr('a\u00a0b\u2028c\u200bd é\n')).toBe("'a\\xa0b\\u2028c\\u200bd é\\n'")
  })

  it('does not find inherited names in a table', () => {
    expect(lookup({ a: 1 }, 'a')).toBe(1)
    expect(lookup({ a: 1 }, 'toString')).toBeUndefined()
    expect(lookup({ a: 1 }, 'constructor')).toBeUndefined()
  })
})
