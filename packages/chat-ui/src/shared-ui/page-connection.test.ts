import { afterEach, describe, expect, it, vi } from 'vitest'
import { pageConnection } from './page-connection'

afterEach(() => { vi.restoreAllMocks(); localStorage.clear() })

describe('saving a page connection', () => {
  it('says whether the browser kept it', () => {
    const page = pageConnection('test.connection')
    expect(page.save({ provider: 'openrouter', apiKey: 'k' })).toBe(true)
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError') })
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    expect(page.save({ provider: 'openrouter', apiKey: 'k2' })).toBe(false)
  })
})
