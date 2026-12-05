import { describe, expect, it } from 'vitest'
import { createStorageConsentStore, hasConsented, recordConsent, runConsentGate, type ConsentStore } from './consent-gate'

function memory(): ConsentStore & { record?: [string, string] } {
  const s: ConsentStore & { record?: [string, string] } = { read: () => s.record?.[0], write: (v, at) => { s.record = [v, at] } }
  return s
}

describe('consent gate', () => {
  it('asks once, records the version with the time, then not again', async () => {
    const store = memory()
    let shown = 0
    const run = () => runConsentGate({ store, version: 'v1', canAsk: true, show: async () => { shown++ }, now: () => new Date('2026-01-02T03:04:05Z') })
    expect(await run()).toBe(true)
    expect(await run()).toBe(false)
    expect(shown).toBe(1)
    expect(store.record).toEqual(['v1', '2026-01-02T03:04:05.000Z'])
  })
  it('asks again for a new version', async () => {
    const store = memory()
    recordConsent(store, 'v1')
    expect(hasConsented(store, 'v2')).toBe(false)
    expect(await runConsentGate({ store, version: 'v2', canAsk: true, show: async () => {} })).toBe(true)
  })
  it('never asks a session that cannot be asked', async () => {
    expect(await runConsentGate({ store: memory(), version: 'v1', canAsk: false, show: async () => { throw new Error('no') } })).toBe(false)
  })
  it('treats an unreadable store as not accepted and an unwritable one as ignored', async () => {
    const broken: ConsentStore = { read: () => { throw new Error('r') }, write: () => { throw new Error('w') } }
    expect(hasConsented(broken, 'v1')).toBe(false)
    expect(await runConsentGate({ store: broken, version: 'v1', canAsk: true, show: async () => {} })).toBe(true)
  })
  it('keeps the version as a plain string in a key-value storage', () => {
    const data = new Map<string, string>()
    const store = createStorageConsentStore({ getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) }, 'k')
    expect(hasConsented(store, 'v1')).toBe(false)
    recordConsent(store, 'v1')
    expect(data.get('k')).toBe('v1')
    expect(hasConsented(store, 'v1')).toBe(true)
  })
})
