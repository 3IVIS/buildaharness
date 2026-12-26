import { describe, it, expect } from 'vitest'
import { AccountStore, type AccountSettings } from '../mail-contract.js'
import { signInImap, tauriImapPlatform, resolveImapServer, reopenImapAccount, removeImapAccount, suggestImapSettings, ImapSignInError } from './imap-sign-in.js'
import type { MailAccountDetails } from '../mail-contract.js'
import { ImapFixtureServer } from '../mail-testkit-contract.js'
import { generateSyntheticMailbox } from '../mail-testkit-contract.js'
import type { MailInvoke } from './tauri-mail-client.js'

const mem = (): AccountSettings & { raw: Map<string, unknown> } => { const raw = new Map<string, unknown>(); return { raw, getSetting: async (k) => raw.get(k), setSetting: async (k, v) => { raw.set(k, structuredClone(v)) } } }

/** A fake of the Rust side: a keychain, a host allow-list, and an IMAP fixture server behind `mail_imap_run`. */
function fakeRust(opts: { password?: string; reachable?: boolean } = {}) {
  const keychain = new Map<string, string>()
  const hosts = new Map<string, Set<string>>()
  const server = new ImapFixtureServer(generateSyntheticMailbox({ seed: 3 }), {})
  const log: string[] = []
  const invoke: MailInvoke = async <T,>(cmd: string, args: Record<string, unknown> = {}) => {
    log.push(cmd)
    const id = args.accountId as string
    switch (cmd) {
      case 'mail_register_host': (hosts.get(id) ?? hosts.set(id, new Set()).get(id)!).add(args.host as string); return undefined as T
      case 'mail_imap_set_password': keychain.set(id, args.password as string); return undefined as T
      case 'mail_imap_clear_password': keychain.delete(id); return undefined as T
      case 'mail_imap_run': {
        if (opts.reachable === false) throw 'provider_error: connection refused'
        if (!hosts.get(id)?.has((args.server as { host: string }).host)) throw 'host_rejected: not registered'
        if (keychain.get(id) !== (opts.password ?? 'good-app-password')) throw 'sign_in_failed: bad credentials'
        const cmds = (args.commands as Array<{ command: string; literal: string | null }>).map((c) => ({ command: c.command, ...(c.literal ? { literal: c.literal } : {}) }))
        return { responses: await server.run(cmds) } as T
      }
      default: throw `bad_request: unexpected ${cmd}`
    }
  }
  return { invoke, keychain, hosts, log }
}

describe('resolveImapServer', () => {
  it('a preset fills the hosts; a typed server needs plain host names', () => {
    expect(resolveImapServer({ preset: 'fastmail', address: 'a@b.org', password: 'x' }).imapHost).toBe('imap.fastmail.com')
    expect(resolveImapServer({ address: 'a@b.org', password: 'x', imapHost: 'IMAP.Example.com' })).toMatchObject({ imapHost: 'imap.example.com', smtpHost: 'smtp.example.com', imapPort: 993, smtpPort: 465 })
    for (const bad of ['https://imap.example.com', 'imap.example.com:993', 'localhost', '']) expect(() => resolveImapServer({ address: 'a@b.org', password: 'x', imapHost: bad })).toThrow(ImapSignInError)
  })
  it('rejects a bad address and an empty password in plain words', () => {
    expect(() => resolveImapServer({ preset: 'icloud', address: 'nope', password: 'x' })).toThrow(/email address/)
    expect(() => resolveImapServer({ preset: 'icloud', address: 'a@b.org', password: '' })).toThrow(/app password/)
  })
})

describe('signInImap', () => {
  const input = { preset: 'fastmail', address: 'me@example.org', password: 'good-app-password' }
  it('registers the hosts, stores the password in the keychain only, logs in, and saves a record without any secret', async () => {
    const rust = fakeRust(); const settings = mem(); const store = new AccountStore(settings)
    const { record, provider } = await signInImap({ invoke: rust.invoke, store, newId: () => 'a1' }, input)
    expect(rust.log.slice(0, 2)).toEqual(['mail_register_host', 'mail_register_host'])
    expect(rust.keychain.get('imap:a1')).toBe('good-app-password')
    expect(JSON.stringify(settings.raw.get('email.accounts.v1'))).not.toContain('good-app-password')
    expect(record.permissions).toEqual({ move: true, send: false, delete: false })
    expect(record.aieliaMayRead).toBe(false) // signing in is not consent for the AI
    expect(provider.account.aieliaMayRead).toBe(false)
    expect((await provider.listFolders()).some((f) => f.kind === 'inbox')).toBe(true)
    expect((await store.list()).map((a) => a.id)).toEqual(['imap:a1'])
  })
  it('a wrong password leaves nothing behind and says what to do for that provider', async () => {
    const rust = fakeRust(); const store = new AccountStore(mem())
    const err = await signInImap({ invoke: rust.invoke, store, newId: () => 'a2' }, { ...input, preset: 'icloud', password: 'wrong' }).catch((e) => e)
    expect(err).toBeInstanceOf(ImapSignInError); expect(err.code).toBe('wrong_password'); expect(err.message).toMatch(/app-specific password/)
    expect(err.message).not.toContain('wrong')
    expect(rust.keychain.size).toBe(0); expect(await store.list()).toEqual([])
  })
  it('an unreachable server is reported as such and nothing is stored', async () => {
    const rust = fakeRust({ reachable: false }); const store = new AccountStore(mem())
    const err = await signInImap({ invoke: rust.invoke, store }, input).catch((e) => e)
    expect(err.code).toBe('host_unreachable'); expect(rust.keychain.size).toBe(0); expect(await store.list()).toEqual([])
  })
  it('refuses the same account twice without touching the keychain', async () => {
    const rust = fakeRust(); const store = new AccountStore(mem())
    await signInImap({ invoke: rust.invoke, store, newId: () => 'a1' }, input)
    const before = rust.log.length
    await expect(signInImap({ invoke: rust.invoke, store, newId: () => 'a3' }, input)).rejects.toMatchObject({ code: 'duplicate' })
    expect(rust.log.length).toBe(before)
  })
  it('send and delete are refused for the new account by default; a move works', async () => {
    const rust = fakeRust(); const store = new AccountStore(mem())
    const { provider } = await signInImap({ invoke: rust.invoke, store, newId: () => 'a1' }, input)
    await expect(provider.send('d')).rejects.toMatchObject({ code: 'not_permitted' })
    const inbox = (await provider.listFolders()).find((f) => f.kind === 'inbox')!
    const arch = (await provider.listFolders()).find((f) => f.kind === 'archive')!
    const m = (await provider.listMessages(inbox.id, { limit: 1 })).items[0]!
    await provider.move([m.id], arch.id)
  })
  it('after a restart the hosts are registered again and the saved account works without the password being asked for', async () => {
    const rust = fakeRust(); const store = new AccountStore(mem())
    const { record } = await signInImap({ invoke: rust.invoke, store, newId: () => 'a1' }, input)
    rust.hosts.clear()
    const p = await reopenImapAccount(rust.invoke, record)
    expect((await p.listFolders()).length).toBeGreaterThan(0)
    expect(rust.log.filter((c) => c === 'mail_imap_set_password')).toHaveLength(1)
  })
  it('removing an account clears the keychain and the record', async () => {
    const rust = fakeRust(); const store = new AccountStore(mem())
    await signInImap({ invoke: rust.invoke, store, newId: () => 'a1' }, input)
    await removeImapAccount({ invoke: rust.invoke, store }, 'imap:a1')
    expect(rust.keychain.size).toBe(0); expect(await store.list()).toEqual([])
  })
})

describe('suggestImapSettings (filling the form from Apple Mail)', () => {
  const d = (over: Partial<MailAccountDetails> = {}): MailAccountDetails => ({ id: 'A1', name: 'Work', kind: 'imap', user: 'me@example.org', host: 'imap.ionos.de', port: 993, ssl: true, addresses: ['me@example.org'], outgoingHost: 'smtp.ionos.de', ...over })
  it('takes address, user and servers from Mail and needs only a password', () => {
    expect(suggestImapSettings(d())).toMatchObject({ supported: true, address: 'me@example.org', user: 'me@example.org', imapHost: 'imap.ionos.de', smtpHost: 'smtp.ionos.de' })
  })
  it('recognises a preset by its server and uses the preset\'s mail server', () => {
    expect(suggestImapSettings(d({ host: 'IMAP.Fastmail.com', outgoingHost: '' }))).toMatchObject({ preset: 'fastmail', imapHost: 'imap.fastmail.com', smtpHost: 'smtp.fastmail.com' })
  })
  it('an iCloud account with no server shown maps to the iCloud preset', () => {
    expect(suggestImapSettings(d({ kind: 'iCloud', host: '', port: 0, outgoingHost: '' }))).toMatchObject({ supported: true, preset: 'icloud', imapHost: 'imap.mail.me.com' })
  })
  it('a missing outgoing server is derived from the incoming one', () => {
    expect(suggestImapSettings(d({ outgoingHost: '' })).smtpHost).toBe('smtp.ionos.de')
  })
  it('lists accounts it cannot use, with the reason', () => {
    expect(suggestImapSettings(d({ kind: 'pop' }))).toMatchObject({ supported: false, reason: expect.stringMatching(/POP/) })
    expect(suggestImapSettings(d({ host: '' }))).toMatchObject({ supported: false, reason: expect.stringMatching(/Exchange/) })
    expect(suggestImapSettings(d({ port: 143 }))).toMatchObject({ supported: false, reason: expect.stringMatching(/993/) })
    expect(suggestImapSettings(d({ addresses: [], user: 'name-only' }))).toMatchObject({ supported: false })
  })
  it('the suggestion carries no password field', () => {
    expect(Object.keys(suggestImapSettings(d())).join(',')).not.toMatch(/pass|secret|token/i)
  })
})

describe('removing a stored password that the keychain refuses', () => {
  it('says so in words, not as Rust\'s code', async () => {
    const platform = tauriImapPlatform(async () => { throw 'keychain_cancelled: x' })
    await expect(platform.clearPassword('a')).rejects.toThrow('The keychain request was cancelled')
  })
})
