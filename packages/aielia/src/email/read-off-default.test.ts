import { describe, expect, it } from 'vitest'
import { createLocalMailboxWith, READ_OFF_REPLY, assembleMailboxWith } from '@buildaharness/runtime/mail'
import { AccountStore } from '../mail-contract.js'
import { createEmailAccountsApp } from './accounts-app.js'
import { loadLocalPrivacy } from '../mail-contract.js'
import { FixtureLocalSource, FIXTURE_LOCAL_ACCOUNT } from '../mail-testkit-contract.js'
import { resultOf } from '../index.js'
import { generateSyntheticMailbox } from '../mail-testkit-contract.js'

const mem = () => { const m = new Map<string, unknown>(); return { getSetting: async (k: string) => m.get(k), setSetting: async (k: string, v: unknown) => { m.set(k, v) }, removeSetting: async (k: string) => { m.delete(k) } } }

describe('nothing reaches the model before the read switch is turned on', () => {
  it('a local account with nothing stored is off', async () => {
    expect((await loadLocalPrivacy(mem(), 'a1')).aieliaMayRead).toBe(false)
  })

  it('a local mailbox with no stored privacy makes no model call, and says how to turn it on', async () => {
    const calls: unknown[] = []
    for (const privacy of [undefined, { aieliaMayRead: false, excludedFolders: [], excludedSenders: [] }]) {
      const box = await createLocalMailboxWith(
        { source: new FixtureLocalSource(generateSyntheticMailbox({ seed: 2 })), accountIds: [FIXTURE_LOCAL_ACCOUNT], windowDays: 'all', llm: 'model', ...(privacy ? { privacy } : {}) },
        {
          modelOf: () => async () => { calls.push(1); return '{}' },
          assemble: (parts, o) => assembleMailboxWith(parts, o, { modelOf: () => async () => '', createWorkbench: () => ({ refresh: async () => calls.push(1) }), createApp: () => ({}), askApp: async () => { calls.push(1); return { reply: '', cited: [] } }, notConnectedReply: 'no model' }),
        },
      )
      expect(box.readOff).toBe(true)
      expect((await box.ask('Summarise my unread mail')).reply).toBe(READ_OFF_REPLY)
    }
    expect(calls).toEqual([])
  })

  it('an "on" that signing in once stored is not a choice; a choice made in settings is kept', async () => {
    const settings = mem()
    const store = new AccountStore(settings)
    const old = { id: 'imap:old', route: 'imap' as const, address: 'o@example.org', displayName: 'O', aieliaMayRead: true, permissions: { move: true, send: false, delete: false }, excludedFolders: [], excludedSenders: [], windowDays: 30 as const, createdAt: '2026-11-01T00:00:00Z' }
    await store.add(old as never)
    expect((await store.get('imap:old'))!.aieliaMayRead).toBe(false)
    const app = createEmailAccountsApp({ settings, invoke: () => async () => undefined as never })
    await resultOf(app.app.start('setPrivacy', { id: 'imap:old', privacy: { aieliaMayRead: true, excludedFolders: [], excludedSenders: [] } }))
    expect((await store.get('imap:old'))!.aieliaMayRead).toBe(true)
  })
})
