import { describe, it, expect } from 'vitest'
import { AccountStore, AccountStoreError, nextSignInState, describeSignInState, type AccountRecord, type AccountSettings, type SignInState } from '../mail-contract.js'
import { DEFAULT_PERMISSIONS } from '../mail-contract.js'

const mem = (): AccountSettings & { raw: Map<string, unknown> } => { const raw = new Map<string, unknown>(); return { raw, getSetting: async (k) => raw.get(k), setSetting: async (k, v) => { raw.set(k, structuredClone(v)) } } }
const rec = (over: Partial<AccountRecord> = {}): AccountRecord => ({
  id: 'imap:1', route: 'imap', address: 'me@example.org', displayName: 'Me', aieliaMayRead: true, permissions: { ...DEFAULT_PERMISSIONS },
  excludedFolders: [], excludedSenders: [], windowDays: 30, createdAt: '2026-11-24T00:00:00.000Z',
  server: { preset: 'fastmail', imapHost: 'imap.fastmail.com', imapPort: 993, smtpHost: 'smtp.fastmail.com', smtpPort: 465, user: 'me@example.org' }, ...over,
})

describe('AccountStore', () => {
  it('adds, lists, updates and removes', async () => {
    const s = new AccountStore(mem())
    await s.add(rec())
    expect((await s.list()).map((a) => a.id)).toEqual(['imap:1'])
    const u = await s.update('imap:1', { permissions: { move: true, send: true, delete: false } })
    expect(u.permissions).toEqual({ move: true, send: true, delete: false })
    await s.remove('imap:1')
    expect(await s.list()).toEqual([])
  })
  it('a new account has send and delete off', async () => {
    const s = new AccountStore(mem())
    await s.add(rec({ permissions: undefined as never }))
    expect((await s.list())[0]!.permissions).toEqual({ move: true, send: false, delete: false })
  })
  it('refuses a duplicate of the same address on the same route', async () => {
    const s = new AccountStore(mem())
    await s.add(rec())
    await expect(s.add(rec({ id: 'imap:2', address: 'ME@example.org' }))).rejects.toMatchObject({ code: 'duplicate' })
  })
  it('refuses to store a password or token, in a record or a patch', async () => {
    const s = new AccountStore(mem())
    await expect(s.add({ ...rec(), password: 'x' } as never)).rejects.toBeInstanceOf(AccountStoreError)
    await expect(s.add({ ...rec(), server: { ...rec().server!, appPassword: 'x' } } as never)).rejects.toMatchObject({ code: 'secret_in_record' })
    await s.add(rec())
    await expect(s.update('imap:1', { refreshToken: 'x' } as never)).rejects.toMatchObject({ code: 'secret_in_record' })
  })
  it('drops a stored record that contains a secret field, and keeps the others', async () => {
    const m = mem()
    m.raw.set('email.accounts.v1', [{ ...rec(), token: 'leak' }, rec({ id: 'imap:2', address: 'b@example.org' })])
    expect((await new AccountStore(m).list()).map((a) => a.id)).toEqual(['imap:2'])
  })
  it('ignores garbage on disk', async () => {
    const m = mem(); m.raw.set('email.accounts.v1', 'nope')
    expect(await new AccountStore(m).list()).toEqual([])
  })
  it('the persisted JSON never contains a secret-looking key', async () => {
    const m = mem(); const s = new AccountStore(m)
    await s.add(rec())
    expect(JSON.stringify(m.raw.get('email.accounts.v1'))).not.toMatch(/password|token|secret|verifier/i)
  })
})

describe('sign-in state', () => {
  const run = (events: Parameters<typeof nextSignInState>[1][]): SignInState => events.reduce(nextSignInState, { kind: 'signed_out' } as SignInState)
  it('happy path', () => expect(run([{ type: 'begin' }, { type: 'success' }])).toEqual({ kind: 'ready' }))
  it('denied and cancelled go back to signed out', () => {
    expect(run([{ type: 'begin' }, { type: 'denied', reason: 'no' }]).kind).toBe('signed_out')
    expect(run([{ type: 'begin' }, { type: 'cancel' }]).kind).toBe('signed_out')
  })
  it('a failure keeps its reason', () => expect(run([{ type: 'begin' }, { type: 'failed', reason: 'bad password' }])).toEqual({ kind: 'error', reason: 'bad password' }))
  it('a rejected credential while ready needs a new sign-in; later events do not corrupt it', () => {
    const s = run([{ type: 'begin' }, { type: 'success' }, { type: 'rejected', reason: 'password changed' }, { type: 'success' }])
    expect(s).toEqual({ kind: 'sign_in_needed', reason: 'password changed' })
    expect(nextSignInState(s, { type: 'begin' }).kind).toBe('signing_in')
  })
  it('a late success when signed out is ignored', () => expect(run([{ type: 'success' }]).kind).toBe('signed_out'))
  it('sign out always works; every state has a sentence', () => {
    expect(run([{ type: 'begin' }, { type: 'success' }, { type: 'sign_out' }]).kind).toBe('signed_out')
    for (const k of ['signed_out', 'signing_in', 'ready'] as const) expect(describeSignInState({ kind: k })).toBeTruthy()
    expect(describeSignInState({ kind: 'sign_in_needed', reason: 'x' })).toContain('x')
  })
})
