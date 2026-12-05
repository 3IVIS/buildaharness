import { describe, expect, it } from 'vitest'
import { partialJsonString } from './partial-json'

describe('partial JSON string', () => {
  it('is undefined until the value has opened', () => {
    expect(partialJsonString('{"markdown"', 'markdown')).toBeUndefined()
    expect(partialJsonString('{"markdown":', 'markdown')).toBeUndefined()
    expect(partialJsonString('{"name":"x"}', 'markdown')).toBeUndefined()
  })
  it('gives what has arrived with escapes decoded and a half escape left out', () => {
    expect(partialJsonString('{"name":"a","markdown":"# T\\n\\nHello \\u00e9', 'markdown')).toBe('# T\n\nHello é')
    expect(partialJsonString('{"markdown":"ab\\', 'markdown')).toBe('ab')
    expect(partialJsonString('{"markdown":"ab\\u00', 'markdown')).toBe('ab')
    expect(partialJsonString('{"markdown":"done","name":"x"}', 'markdown')).toBe('done')
  })
})
