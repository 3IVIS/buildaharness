import { describe, expect, it } from 'vitest'
import { bulletLines, clipWithNote, contextBlock } from './turn-context'

describe('turn context', () => {
  it('writes a block, or nothing without a body', () => {
    expect(contextBlock('About x', 'body')).toBe('\n\n[About x]\nbody')
    expect(contextBlock('About x', '')).toBe('')
    expect(contextBlock('About x', undefined)).toBe('')
  })
  it('clips with a note and lists bullets', () => {
    expect(clipWithNote('abcdef', 3)).toBe('abc\n[... the rest is not shown]')
    expect(clipWithNote('abc', 3)).toBe('abc')
    expect(bulletLines(['a', 'b'])).toBe('- a\n- b')
    expect(bulletLines([])).toBeUndefined()
  })
})
