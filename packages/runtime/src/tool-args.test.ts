import { describe, expect, it } from 'vitest'
import { optionalStringArg, requireNonEmptyStringArg, requireStringArg } from './tool-args'

describe('requireStringArg', () => {
  it('returns a string argument, the empty string included', () => {
    expect(requireStringArg({ path: 'a.txt' }, 'path')).toBe('a.txt')
    expect(requireStringArg({ path: '' }, 'path')).toBe('')
  })

  it.each([{}, { path: 1 }, { path: null }])('refuses %j', (input) => {
    expect(() => requireStringArg(input, 'path')).toThrow('"path" argument must be a string')
  })
})

class Mine extends Error {}

describe('non-blank and optional string arguments', () => {
  it('throws the error the caller makes', () => {
    expect(requireNonEmptyStringArg({ a: 'x' }, 'a')).toBe('x')
    expect(() => requireNonEmptyStringArg({ a: '  ' }, 'a')).toThrow('"a" argument must be a non-empty string')
    expect(() => requireNonEmptyStringArg({ a: 1 }, 'a', (m) => new Mine(m))).toThrow(Mine)
    expect(optionalStringArg({}, 'a')).toBeUndefined()
    expect(optionalStringArg({ a: null }, 'a')).toBeUndefined()
    expect(optionalStringArg({ a: '' }, 'a')).toBeUndefined()
    expect(optionalStringArg({ a: 's' }, 'a')).toBe('s')
    expect(() => optionalStringArg({ a: 2 }, 'a', (m) => new Mine(m))).toThrow('"a" argument must be a string')
  })
})
