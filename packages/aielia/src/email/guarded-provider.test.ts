import { describe, it, expect } from 'vitest'
import { FakeEmailProvider } from '../mail-testkit-contract.js'
import { EmailProviderError, type EmailProvider } from '../mail-contract.js'
import { DEFAULT_PERMISSIONS, GuardedProvider, normalisePermissions, type AccountPermissions } from '../mail-contract.js'

/** Counts every call that reaches the inner provider, so a refusal can be shown to stop before it. */
function spy(inner: EmailProvider): { p: EmailProvider; calls: string[] } {
  const calls: string[] = []
  const p = new Proxy(inner, { get(t, k, r) { const v = Reflect.get(t, k, r); return typeof v === 'function' ? (...a: unknown[]) => { calls.push(String(k)); return (v as (...x: unknown[]) => unknown).apply(t, a) } : v } })
  return { p, calls }
}
const code = async (f: () => Promise<unknown>): Promise<string> => { try { await f(); return 'ok' } catch (e) { return e instanceof EmailProviderError ? e.code : 'other' } }

describe('GuardedProvider', () => {
  it('defaults: move on, send off, delete off', () => {
    expect(DEFAULT_PERMISSIONS).toEqual({ move: true, send: false, delete: false })
    expect(normalisePermissions()).toEqual(DEFAULT_PERMISSIONS)
    expect(normalisePermissions({ send: true })).toEqual({ move: true, send: true, delete: false })
  })

  it('reads always pass through', async () => {
    const { p, calls } = spy(new FakeEmailProvider())
    const g = new GuardedProvider(p, () => ({ move: false, send: false, delete: false }))
    await g.listFolders(); await g.listMessages('fld-inbox'); await g.search({ text: 'a' }); await g.listChanges()
    expect(calls).toEqual(['listFolders', 'listMessages', 'search', 'listChanges'])
  })

  it('moving works by default and changes the mailbox', async () => {
    const f = new FakeEmailProvider()
    const g = new GuardedProvider(f, () => DEFAULT_PERMISSIONS)
    const m = (await f.listMessages('fld-inbox', { limit: 1 })).items[0]!
    const dest = (await f.listFolders()).find((x) => x.kind === 'archive')!
    await g.move([m.id], dest.id)
    expect((await f.getMessage(m.id)).folderIds).toEqual([dest.id])
  })

  it('send is refused by default, before the inner provider is called', async () => {
    const { p, calls } = spy(new FakeEmailProvider())
    const g = new GuardedProvider(p, () => DEFAULT_PERMISSIONS)
    expect(await code(() => g.send('d1'))).toBe('not_permitted')
    expect(calls).toEqual([])
  })

  it('with delete off, delete moves a message to Trash and refuses one already in Trash', async () => {
    const f = new FakeEmailProvider()
    const g = new GuardedProvider(f, () => DEFAULT_PERMISSIONS)
    const trash = (await f.listFolders()).find((x) => x.kind === 'trash')!
    const m = (await f.listMessages('fld-inbox', { limit: 1 })).items[0]!
    await g.delete([m.id])
    expect((await f.getMessage(m.id)).folderIds).toEqual([trash.id])
    expect(await code(() => g.delete([m.id]))).toBe('not_permitted')
    expect((await f.getMessage(m.id)).folderIds).toEqual([trash.id])
  })

  it('with delete off and move off, delete is refused outright', async () => {
    const { p, calls } = spy(new FakeEmailProvider())
    const g = new GuardedProvider(p, () => ({ move: false, send: false, delete: false }))
    expect(await code(() => g.delete(['x']))).toBe('not_permitted')
    expect(calls).toEqual([])
  })

  it('with move off, every change is refused, including drafts', async () => {
    const { p, calls } = spy(new FakeEmailProvider())
    const g = new GuardedProvider(p, () => ({ move: false, send: true, delete: true }))
    for (const f of [() => g.move(['x'], 'y'), () => g.label(['x'], 'y', true), () => g.flag(['x'], true), () => g.markRead(['x'], true),
      () => g.createDraft({ to: [{ address: 'a@b.c' }], subject: 's', textBody: 'b' })]) expect(await code(f)).toBe('not_permitted')
    expect(calls).toEqual([])
  })

  it('a switch turned on takes effect on the next call, without rebuilding', async () => {
    const f = new FakeEmailProvider()
    let perms: AccountPermissions = { ...DEFAULT_PERMISSIONS }
    const g = new GuardedProvider(f, () => perms)
    const m = (await f.listMessages('fld-inbox', { limit: 1 })).items[0]!
    await g.delete([m.id]) // moved to Trash
    expect(await code(() => g.delete([m.id]))).toBe('not_permitted')
    perms = { ...perms, delete: true }
    expect(await code(() => g.delete([m.id]))).toBe('ok')
  })

  it('the refusal message names the switch and says nothing reached the server', async () => {
    const g = new GuardedProvider(new FakeEmailProvider(), () => DEFAULT_PERMISSIONS)
    await expect(g.send('d')).rejects.toThrow(/turn on "Send mail" in Email settings.*Nothing was sent to the mail server/)
  })
})
