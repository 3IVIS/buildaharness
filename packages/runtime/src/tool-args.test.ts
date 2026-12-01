import { describe, expect, it } from 'vitest'
import { requireStringArg } from './tool-args'

describe('requireStringArg', () => {
  it('returns a string argument, the empty string included', () => {
    expect(requireStringArg({ path: 'a.txt' }, 'path')).toBe('a.txt')
    expect(requireStringArg({ path: '' }, 'path')).toBe('')
  })

  it.each([{}, { path: 1 }, { path: null }])('refuses %j', (input) => {
    expect(() => requireStringArg(input, 'path')).toThrow('"path" argument must be a string')
  })
})
