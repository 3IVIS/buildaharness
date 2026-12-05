import { describe, expect, it } from 'vitest'
import { listAnswer, objectWithList, textOr } from './answer-reading'

describe('answer reading', () => {
  it('takes the list at the key, and nothing otherwise', () => {
    const read = listAnswer<number>('ids')
    expect(read({ ids: [1, 2] })).toEqual([1, 2])
    expect(read({ ids: 'x' })).toBeUndefined()
    expect(read({})).toBeUndefined()
    expect(read(null)).toBeUndefined()
    expect(read('text')).toBeUndefined()
    expect(read([1])).toBeUndefined()
  })
  it('keeps the whole object when the list is there', () => {
    const read = objectWithList<{ affected: unknown[]; extra?: number }>('affected')
    const answer = { affected: [], extra: 1 }
    expect(read(answer)).toBe(answer)
    expect(read({ affected: 3 })).toBeUndefined()
    expect(read(undefined)).toBeUndefined()
  })
  it('falls back for a blank or non-string text', () => {
    expect(textOr('  why ', 'x')).toBe('why')
    expect(textOr('  ', 'x')).toBe('x')
    expect(textOr(4, 'x')).toBe('x')
  })
})
