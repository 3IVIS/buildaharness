import { describe, expect, it } from 'vitest'
import { claimWhy, splitAddress } from './write-view'

describe('splitAddress', () => {
  it('keeps a bare domain whole instead of printing the scheme after it', () => {
    expect(splitAddress('https://openrouter.ai')).toEqual({ name: 'openrouter.ai', dir: '' })
    expect(splitAddress('https://openrouter.ai/')).toEqual({ name: 'openrouter.ai', dir: '' })
    expect(splitAddress('https://x.test/docs/a?b=1')).toEqual({ name: 'a', dir: 'https://x.test/docs/' })
    expect(splitAddress('src/a.ts')).toEqual({ name: 'a.ts', dir: 'src/' })
  })
})

describe('claimWhy', () => {
  it('gives the reason only while the verdict applies', () => {
    const claim = { check: { reason: ' too strong ' } }
    expect(claimWhy(claim, 'partly_supported')).toBe('too strong')
    expect(claimWhy(claim, 'stale')).toBeUndefined()
    expect(claimWhy({}, 'supported')).toBeUndefined()
  })
})
