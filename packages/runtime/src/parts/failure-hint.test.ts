import { describe, expect, it } from 'vitest'
import { failureHint } from './failure-hint'

const HINTS = { check: 'check key', signIn: 'sign in' }

describe('failure hint', () => {
  it('says sign in only for the signed-in backend', () => {
    expect(failureHint('claude-cli', HINTS)).toBe('sign in')
    expect(failureHint('proxy', HINTS)).toBe('check key')
    expect(failureHint(undefined, HINTS)).toBe('check key')
  })
  it('takes the name of the signed-in backend', () => {
    expect(failureHint('local', HINTS, 'local')).toBe('sign in')
    expect(failureHint('claude-cli', HINTS, 'local')).toBe('check key')
  })
})
