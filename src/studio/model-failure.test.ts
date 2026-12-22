import { describe, expect, it } from 'vitest'
import { explainModelFailure } from './model-failure'

const withStatus = (status: number, message = 'x'): Error => Object.assign(new Error(message), { cause: { status } })

describe('explaining a model failure', () => {
  it('says what to do about a key the provider refused, from the status and not from any wording', () => {
    expect(explainModelFailure(withStatus(401, 'invalid x-api-key'))).toContain('did not accept the key')
    expect(explainModelFailure(withStatus(403, 'something else entirely'))).toContain('did not accept the key')
  })
  it('tells apart too many requests, the provider being down, and a refused request', () => {
    expect(explainModelFailure(withStatus(429))).toContain('too many requests')
    expect(explainModelFailure(withStatus(503))).toContain('problem on its side (status 503)')
    expect(explainModelFailure(withStatus(404, 'model not found'))).toContain('model not found')
  })
  it('says a request that got no answer could not be reached, whatever the browser called it', () => {
    expect(explainModelFailure(new TypeError('Failed to fetch'))).toContain('could not be reached from this browser')
    expect(explainModelFailure(new TypeError('Load failed'))).toContain('could not be reached from this browser')
  })
  it('shows anything else as it came, with a plain lead-in', () => {
    expect(explainModelFailure(new Error('odd'))).toBe('The model could not be used: odd')
    expect(explainModelFailure('just text')).toBe('The model could not be used: just text')
  })
})
