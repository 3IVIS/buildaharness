import { describe, it, expect } from 'vitest'
import { saysWhereToFix } from './error-classifier.js'

describe('saysWhereToFix', () => {
  it('finds the advice with the service\'s own words after it', () => {
    expect(saysWhereToFix('The anthropic API did not accept your key. Check it in Settings. The service said: invalid x-api-key')).toBe(true)
    expect(saysWhereToFix('The model service is busy.')).toBe(false)
  })
})
