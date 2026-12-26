import { afterEach, describe, expect, it, vi } from 'vitest'
import { localStorageSettings } from './email-settings-store'

afterEach(() => { vi.restoreAllMocks() })

describe('email settings on a device whose storage is full or blocked', () => {
  it('a strict store says a write or a removal failed; the plain one lets it go', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('QuotaExceededError') })
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => { throw new Error('SecurityError') })
    await expect(localStorageSettings({ strict: true }).setSetting('a', 1)).rejects.toThrow('would not store it')
    await expect(localStorageSettings({ strict: true }).removeSetting!('a')).rejects.toThrow('would not store it')
    await expect(localStorageSettings().setSetting('a', 1)).resolves.toBeUndefined()
    await expect(localStorageSettings().removeSetting!('a')).resolves.toBeUndefined()
  })
})
