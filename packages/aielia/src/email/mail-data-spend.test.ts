import { describe, it, expect } from 'vitest'
import { InMemoryEmailCache } from '../mail-contract.js'
import { InMemorySecretStore } from '../mail-contract.js'
import { deleteAllMailData, type RemovableSettings } from '../mail-contract.js'
import { saveReviewWindow } from '../mail-contract.js'
import { createMailSpendMeter } from '../mail-spend-bridge.js'

class MapSettings implements RemovableSettings {
  readonly map = new Map<string, unknown>()
  async getSetting(k: string): Promise<unknown> { return this.map.get(k) }
  async setSetting(k: string, v: unknown): Promise<void> { this.map.set(k, v) }
  async removeSetting(k: string): Promise<void> { this.map.delete(k) }
}

describe('delete all data and the stored spend', () => {
  it('removes the stored spend totals and the review windows, so a restart starts from nothing', async () => {
    const settings = new MapSettings()
    const meter = await createMailSpendMeter(settings, { backend: 'anthropic' })
    await meter.record({ inputTokens: 1_000_000, outputTokens: 0 }, 'mail_triage')
    await saveReviewWindow(settings, 'a1', 90)
    expect((await createMailSpendMeter(settings, {})).spentUsd()).toBeGreaterThan(0)
    await deleteAllMailData({ cache: new InMemoryEmailCache(), secrets: new InMemorySecretStore(), settings, spend: meter }, [{ id: 'a1', provider: 'imap' }])
    expect([...settings.map.keys()]).toEqual([])
    expect((await createMailSpendMeter(settings, {})).spentUsd()).toBe(0)
  })
})
