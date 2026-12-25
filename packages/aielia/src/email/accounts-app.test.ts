import { describe, it, expect } from 'vitest'
import { resultOf } from '../shared-parts.js'
import { createEmailAccountsApp, type EmailAccountsApp } from './accounts-app.js'
import { AccountStore } from '../mail-contract.js'
import { loadLocalAccounts, saveLocalAccounts } from '../mail-contract.js'
import { loadMailPermissions, type RemovableSettings } from '../mail-contract.js'
import { loadMailPrivacy } from '../mail-contract.js'
import { loadReviewWindow } from '../mail-contract.js'
import { ImapFixtureServer } from '../mail-testkit-contract.js'
import { generateSyntheticMailbox } from '../mail-testkit-contract.js'
import type { MailInvoke } from './tauri-mail-client.js'

class MapSettings implements RemovableSettings {
  readonly raw = new Map<string, unknown>()
  async getSetting(k: string): Promise<unknown> { return this.raw.get(k) }
  async setSetting(k: string, v: unknown): Promise<void> { if (v === undefined) this.raw.delete(k); else this.raw.set(k, structuredClone(v)) }
  async removeSetting(k: string): Promise<void> { this.raw.delete(k) }
}

/** A fake of the Rust side: a keychain, a host allow-list, and an IMAP fixture server behind `mail_imap_run`. */
function fakeRust(password = 'good-app-password') {
  const keychain = new Map<string, string>()
  const hosts = new Map<string, Set<string>>()
  const server = new ImapFixtureServer(generateSyntheticMailbox({ seed: 3 }), {})
  const invoke: MailInvoke = async <T,>(cmd: string, args: Record<string, unknown> = {}) => {
    const id = args.accountId as string
    switch (cmd) {
      case 'mail_register_host': (hosts.get(id) ?? hosts.set(id, new Set()).get(id)!).add(args.host as string); return undefined as T
      case 'mail_imap_set_password': keychain.set(id, args.password as string); return undefined as T
      case 'mail_imap_clear_password': keychain.delete(id); return undefined as T
      case 'mail_imap_run': {
        if (keychain.get(id) !== password) throw 'sign_in_failed: bad credentials'
        const cmds = (args.commands as Array<{ command: string; literal: string | null }>).map((c) => ({ command: c.command, ...(c.literal ? { literal: c.literal } : {}) }))
        return { responses: await server.run(cmds) } as T
      }
      default: throw `bad_request: unexpected ${cmd}`
    }
  }
  return { invoke, keychain }
}

const run = <K extends Parameters<EmailAccountsApp['start']>[0]>(app: EmailAccountsApp, name: K, input?: unknown) => resultOf(app.start(name, input))
const signIn = { preset: 'fastmail', address: 'me@example.org', password: 'good-app-password' }

describe('the connect and settings app', () => {
  it('names every action, each with a stop kind and an input', () => {
    const { app } = createEmailAccountsApp({ settings: new MapSettings(), invoke: () => undefined })
    expect(app.describe().actions.map((a) => a.name).sort()).toEqual(
      ['accounts', 'deleteAll', 'disconnect', 'mailboxSettings', 'permissions', 'reopenImap', 'setPermissions', 'setPrivacy', 'setSwitches', 'setWindow', 'signInImap', 'useLocalAccounts'],
    )
  })

  it('signs in, keeps the provider out of the result, never lets the password reach the record or the result', async () => {
    const rust = fakeRust(); const settings = new MapSettings()
    const { app, providerOf } = createEmailAccountsApp({ settings, invoke: () => rust.invoke })
    const r = await run(app, 'signInImap', signIn)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(JSON.stringify(r)).not.toContain('good-app-password')
    expect(JSON.stringify([...settings.raw.values()])).not.toContain('good-app-password')
    expect((await providerOf(r.record.id)!.listFolders()).some((f) => f.kind === 'inbox')).toBe(true)
    expect((await run(app, 'accounts')).saved.map((a) => a.id)).toEqual([r.record.id])
  })

  it('reports a failed sign-in as a result with the code, and leaves nothing behind', async () => {
    const rust = fakeRust(); const settings = new MapSettings()
    const { app, providerOf } = createEmailAccountsApp({ settings, invoke: () => rust.invoke })
    const r = await run(app, 'signInImap', { ...signIn, password: 'wrong' })
    expect(r).toMatchObject({ ok: false, code: 'wrong_password' })
    expect(rust.keychain.size).toBe(0)
    expect(await new AccountStore(settings).list()).toEqual([])
    expect(providerOf('imap:anything')).toBeUndefined()
    const bad = await run(app, 'signInImap', { preset: 'fastmail', address: 'nope', password: 'x' })
    expect(bad).toMatchObject({ ok: false, code: 'invalid_input' })
  })

  it('says signing in is not available when the surface has no desktop commands', async () => {
    const { app } = createEmailAccountsApp({ settings: new MapSettings(), invoke: () => undefined })
    expect(await run(app, 'signInImap', signIn)).toMatchObject({ ok: false, message: 'Signing in is not available here.' })
    expect((await run(app, 'accounts')).saved).toEqual([])
  })

  it('reopens a saved account and fails in words for one it does not have', async () => {
    const rust = fakeRust(); const settings = new MapSettings()
    const first = createEmailAccountsApp({ settings, invoke: () => rust.invoke })
    const r = await run(first.app, 'signInImap', signIn)
    if (!r.ok) throw new Error('sign-in failed')
    const second = createEmailAccountsApp({ settings, invoke: () => rust.invoke })
    expect((await run(second.app, 'reopenImap', { id: r.record.id })).record.address).toBe('me@example.org')
    expect(second.providerOf(r.record.id)).toBeDefined()
    await expect(run(second.app, 'reopenImap', { id: 'imap:none' })).rejects.toThrow(/not saved/)
  })

  it('saves privacy, review window and permissions, and lists them back', async () => {
    const rust = fakeRust(); const settings = new MapSettings(); const seen: string[] = []
    const { app } = createEmailAccountsApp({ settings, invoke: () => rust.invoke, onPrivacy: (id) => seen.push(id) })
    const r = await run(app, 'signInImap', signIn)
    if (!r.ok) throw new Error('sign-in failed')
    const privacy = { aieliaMayRead: false, excludedFolders: ['Receipts'], excludedSenders: ['@spam.example'] }
    expect((await run(app, 'setPrivacy', { id: r.record.id, privacy })).record?.excludedFolders).toEqual(['Receipts'])
    await run(app, 'setWindow', { id: r.record.id, window: 90 })
    await run(app, 'setPermissions', { permissions: { organiseWithoutAsking: true, spendCapUsd: 5 } })
    expect(seen).toEqual([r.record.id])
    expect(await loadReviewWindow(settings, r.record.id)).toBe(90)
    expect(await loadMailPermissions(settings)).toEqual({ organiseWithoutAsking: true, spendCapUsd: 5 })
    expect(await run(app, 'permissions')).toEqual({ organiseWithoutAsking: true, spendCapUsd: 5 })
    const view = (await run(app, 'accounts')).accounts[0]!
    expect(view).toMatchObject({ id: r.record.id, provider: 'imap', reviewWindow: 90, privacy })
    expect(await run(app, 'mailboxSettings', { accountId: r.record.id, local: false, windowDays: 7 })).toMatchObject({ window: 90, privacy: null })
    await expect(run(app, 'setWindow', { id: r.record.id, window: 14 })).rejects.toThrow(/not valid/)
  })

  it('a local account: chosen, shown with its own privacy defaults, saved under its prefixed id, and removed on disconnect', async () => {
    const settings = new MapSettings()
    const { app } = createEmailAccountsApp({ settings, invoke: () => undefined })
    await saveLocalAccounts(settings, [{ id: 'old', label: 'Old' }])
    await run(app, 'useLocalAccounts', { ids: ['a1', 'a2'], labels: { a1: 'Work' } })
    expect((await loadLocalAccounts(settings)).map((a) => [a.id, a.label])).toEqual([['old', 'Old'], ['a1', 'Work'], ['a2', 'a2']])
    expect(await run(app, 'mailboxSettings', { accountId: 'a1', local: true })).toMatchObject({ privacy: { aieliaMayRead: false }, window: 30 })
    const privacy = { aieliaMayRead: false, excludedFolders: [], excludedSenders: [] }
    expect((await run(app, 'setPrivacy', { id: 'local:a1', privacy })).record).toBeNull()
    expect(await loadMailPrivacy(settings, 'local:a1')).toEqual(privacy)
    const view = (await run(app, 'accounts')).accounts.find((a) => a.id === 'local:a1')!
    expect(view).toMatchObject({ address: 'Work', provider: 'apple_mail', privacy })
    const gone = await run(app, 'disconnect', { id: 'local:a1' })
    expect(gone.removed).toContain('settings')
    expect(gone.revoke.where).toMatch(/privacy settings/)
    expect((await loadLocalAccounts(settings)).map((a) => a.id)).toEqual(['old', 'a2'])
    expect(await loadMailPrivacy(settings, 'local:a1')).toEqual({ aieliaMayRead: false, excludedFolders: [], excludedSenders: [] })
  })

  it('changes the switches of a signed-in account, and disconnect takes the password out of the keychain and the account out of the list', async () => {
    const rust = fakeRust(); const settings = new MapSettings()
    const { app, providerOf } = createEmailAccountsApp({ settings, invoke: () => rust.invoke })
    const r = await run(app, 'signInImap', signIn)
    if (!r.ok) throw new Error('sign-in failed')
    expect((await run(app, 'setSwitches', { id: r.record.id, permissions: { move: false, send: true, delete: false } })).record.permissions).toEqual({ move: false, send: true, delete: false })
    const gone = await run(app, 'disconnect', { id: r.record.id })
    expect(gone.revoke.where).toBe('your mail provider')
    expect(rust.keychain.size).toBe(0)
    expect(await new AccountStore(settings).list()).toEqual([])
    expect(providerOf(r.record.id)).toBeUndefined()
  })

  it('delete everything removes accounts, local list, permissions and spend totals, and tells the meter', async () => {
    const rust = fakeRust(); const settings = new MapSettings(); let resets = 0
    const { app } = createEmailAccountsApp({ settings, invoke: () => rust.invoke, spend: () => ({ reset: () => { resets++ } }) })
    const r = await run(app, 'signInImap', signIn)
    if (!r.ok) throw new Error('sign-in failed')
    await run(app, 'useLocalAccounts', { ids: ['a1'], labels: {} })
    await run(app, 'setPermissions', { permissions: { organiseWithoutAsking: true } })
    await run(app, 'deleteAll')
    expect(rust.keychain.size).toBe(0)
    expect(resets).toBe(1)
    expect(await loadLocalAccounts(settings)).toEqual([])
    expect(await loadMailPermissions(settings)).toEqual({ organiseWithoutAsking: false })
    expect(await new AccountStore(settings).list()).toEqual([])
  })
})
