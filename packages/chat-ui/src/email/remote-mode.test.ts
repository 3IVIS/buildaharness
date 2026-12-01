import { describe, it, expect } from 'vitest'
import { FakeEmailProvider, GuardedProvider, DEFAULT_PERMISSIONS } from '@buildaharness/aielia'
import { createRemoteMailbox } from './remote-mode'

describe('createRemoteMailbox', () => {
  it('shows the account\'s folders and inbox in the same shape as the Apple Mail mailbox', async () => {
    const fake = new FakeEmailProvider()
    const box = await createRemoteMailbox({ provider: new GuardedProvider(fake, () => DEFAULT_PERMISSIONS), label: 'Test: me@example.org', windowDays: 365, now: new Date('2026-12-01T00:00:00Z') })
    expect(box.live).toEqual({ label: 'Test: me@example.org', serverSearch: true })
    expect(box.folders.some((f) => f.kind === 'inbox')).toBe(true)
    expect(box.inbox.length).toBeGreaterThan(0)
    expect(box.loadFolder).toBeTypeOf('function')
    expect(box.app.describe().actions.map((a) => a.name)).toEqual(['search'])
    expect((await box.ask('anything')).reply).toMatch(/not connected to a model/)
  })

  it('with the read switch off no model is used even when one is connected', async () => {
    const fake = new FakeEmailProvider()
    fake.account.aieliaMayRead = false
    let called = false
    const llm = { callChatSync: async () => { called = true; return '{}' } } as never
    const box = await createRemoteMailbox({ provider: fake, label: 'x', llm, windowDays: 365, now: new Date('2026-12-01T00:00:00Z') })
    expect(box.app.describe().actions.map((a) => a.name)).toEqual(['search'])
    expect(called).toBe(false)
  })

  it('a move works through the guard and a send is refused before reaching the provider', async () => {
    const fake = new FakeEmailProvider()
    const guarded = new GuardedProvider(fake, () => DEFAULT_PERMISSIONS)
    const box = await createRemoteMailbox({ provider: guarded, label: 'x', windowDays: 365, now: new Date('2026-12-01T00:00:00Z') })
    await expect(box.provider.send('d')).rejects.toMatchObject({ code: 'not_permitted' })
    const m = box.inbox[0]!
    const dest = box.folders.find((f) => f.kind === 'archive')!
    await box.provider.move([m.id], dest.id)
    expect((await fake.getMessage(m.id)).folderIds).toEqual([dest.id])
  })
})
