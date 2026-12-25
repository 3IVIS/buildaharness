import { describe, expect, it } from 'vitest'
import { createMemoryMailbox } from './memory-mail'
import { InMemoryEmailCache } from './mail-cache'
import { createMailboxActions, mailboxAbilities, EmailActionLog, applyChange, previewChange, undoAction, filedMoveKind, organiseApprovalKind, type ActionContext, type FiledMovePlan, type MailCachePort } from './mail-change'
import { SendCoordinator, sendKind, fingerprintMessage } from './mail-send'
import { checkOutgoingText } from './outgoing-text'
import { GuardedProvider } from './guarded-provider'
import type { Account, Folder, Message } from './model'

const account: Account = { id: 'a1', provider: 'fake', address: 'me@example.com', displayName: 'Me', aieliaMayRead: true, excludedFolders: [], excludedSenders: [] }
const folders = ['inbox', 'junk', 'sent', 'drafts'].map((k) => ({ id: k, accountId: 'a1', providerId: k, name: k, kind: k }) as Folder)
const msg = (id: string): Message => ({
  id, accountId: 'a1', threadId: `t-${id}`, providerId: id, folderIds: ['inbox'], from: { address: 'a@x.com' }, to: [{ address: 'me@example.com' }], cc: [],
  subject: `S ${id}`, date: '2026-01-01T00:00:00Z', headers: {}, textBody: 'b', attachments: [], flags: { read: false, starred: false, draft: false },
})
const noCache = (): MailCachePort => ({ getMessage: async () => undefined, upsertMessages: async () => {}, deleteMessages: async () => {} })
const ctx = (provider: ReturnType<typeof createMemoryMailbox>): ActionContext => ({ cache: noCache(), provider, log: new EmailActionLog(), now: () => '2026-11-13T00:00:00.000Z' })

describe('what a person does from the screen', () => {
  it('follows the backend and its switches: nothing is sent or deleted from a mail program, and sending needs its switch', () => {
    expect(mailboxAbilities('apple_mail', { move: true, send: true })).toEqual({ move: true, trash: false, saveDraft: true, send: false })
    expect(mailboxAbilities('imap', { move: true, send: false })).toEqual({ move: true, trash: true, saveDraft: true, send: false })
    expect(mailboxAbilities('imap', { move: false, send: true })).toEqual({ move: false, trash: false, saveDraft: false, send: false })
  })
  it('Delete moves to Trash and can be undone; a switched-off account changes nothing', async () => {
    const box = createMemoryMailbox({ account, folders: [...folders, { id: 'trash', accountId: 'a1', providerId: 'trash', name: 'trash', kind: 'trash' } as Folder], messages: [msg('m1')] })
    const cache = new InMemoryEmailCache()
    await cache.upsertFolders(await box.listFolders())
    let move = false
    const actions = createMailboxActions({ parts: [{ provider: box, cache }], switches: () => ({ move, send: false }), now: () => '2026-11-13T00:00:00.000Z' })
    expect((await actions.apply('a1', { type: 'trash' }, ['m1'])).error).toBeTruthy()
    move = true
    const done = await actions.apply('a1', { type: 'trash' }, ['m1'])
    expect((await box.getMessage('m1')).folderIds).toEqual(['trash'])
    await actions.undo(done.action!.id)
    expect((await box.getMessage('m1')).folderIds).toEqual(['inbox'])
  })
})

describe('mail_change over the in-memory mailbox', () => {
  it('previews first, applies, logs and undoes exactly', async () => {
    const box = createMemoryMailbox({ account, folders, messages: [msg('m1'), msg('m2')] })
    const c = ctx(box)
    const pv = await previewChange(c, { type: 'move', folderId: 'junk' }, ['m1', 'm2'])
    expect(pv.needsConfirmation).toBe(true)
    await expect(applyChange(c, { type: 'move', folderId: 'junk' }, ['m1', 'm2'])).rejects.toMatchObject({ code: 'needs_confirmation' })
    const a = await applyChange(c, { type: 'move', folderId: 'junk' }, ['m1', 'm2'], { confirmed: true })
    expect((await box.getMessage('m1')).folderIds).toEqual(['junk'])
    const r = await undoAction(c, a!.id)
    expect(r.restored.sort()).toEqual(['m1', 'm2'])
    expect((await box.getMessage('m2')).folderIds).toEqual(['inbox'])
    await expect(undoAction(c, a!.id)).rejects.toMatchObject({ code: 'already_undone' })
  })
  it('the approval kinds show the preview and apply only what was confirmed', async () => {
    const kind = organiseApprovalKind({
      get: (id) => (id === 'p1' ? { change: { type: 'move', folderId: 'junk' }, messageIds: ['m1'], preview: { rows: [{ subject: 'S m1' }] } } : undefined),
      confirm: async () => ({ status: 'applied', text: 'ok', actionId: 'act-1' }),
    })
    const shown = await kind.preview({ pendingId: 'p1' })
    expect(shown.basis).toEqual({ change: { type: 'move', folderId: 'junk' }, messageIds: ['m1'] })
    expect(shown.shown).toMatchObject({ summary: 'move to junk 1 message(s)', details: 'S m1', reversible: true })
    const moved = filedMoveKind<FiledMovePlan, string>({ parse: (r) => r as FiledMovePlan, inboxIdsOf: (t) => t.map((x) => `i-${x}`), apply: async () => 'done' })
    const p = await moved.preview({ moves: [{ folderId: 'f', folder: 'F', threadIds: ['a', 'b'] }] })
    expect(p.basis).toEqual([{ folderId: 'f', ids: ['i-a', 'i-b'] }])
    expect(p.shown.summary).toBe('Move 2 message(s)')
  })
})

describe('mail_send over the in-memory mailbox', () => {
  const open = () => createMemoryMailbox({ account, folders, messages: [msg('m1')] })
  it('stages, refuses text with a gap, and sends only what was shown', async () => {
    const box = open()
    const c = new SendCoordinator(new GuardedProvider(box, () => ({ move: true, send: true, delete: false })) as never)
    await expect(c.stage({ to: [{ address: 'x@y.org' }], cc: [], bcc: [], subject: 's', textBody: 'a [[GAP: when?]]' })).rejects.toMatchObject({ code: 'unfilled_gap' })
    const s = await c.stage({ to: [{ address: 'x@y.org' }], cc: [], bcc: [], subject: 's', textBody: 'hello' })
    expect(box.sent).toHaveLength(0)
    expect(s.fingerprint).toBe(fingerprintMessage(s.message))
    await expect(c.approve(s.id, 'wrong')).rejects.toMatchObject({ code: 'needs_reapproval' })
    expect(await c.approve(s.id, s.fingerprint)).toMatchObject({ status: 'sent' })
    expect(box.sent).toHaveLength(1)
  })
  it('the send kind shows the staged text and its basis is the fingerprint', async () => {
    const c = new SendCoordinator(open())
    const s = await c.stage({ to: [{ address: 'x@y.org' }], cc: [], bcc: [], subject: 's', textBody: 'hello' })
    const shown = await sendKind(c).preview({ stagedId: s.id })
    expect(shown.basis).toBe(s.fingerprint)
    expect(shown.shown).toMatchObject({ summary: 'Send "s"', reversible: false })
  })
  it('the text check', () => {
    expect(checkOutgoingText('s', '[unverified: x]')?.code).toBe('unverified_text')
    expect(checkOutgoingText('s', 'fine')).toBeUndefined()
  })
})

describe('two changes to one message at once', () => {
  it('an archive made while the mark-read is still running is not dropped', async () => {
    const box = createMemoryMailbox({ account, folders, messages: [msg('m1')] })
    const c = ctx(box)
    const [read, moved] = await Promise.all([applyChange(c, { type: 'read', read: true }, ['m1']), applyChange(c, { type: 'move', folderId: 'junk' }, ['m1'])])
    expect([!!read, !!moved]).toEqual([true, true])
    expect((await box.getMessage('m1'))).toMatchObject({ folderIds: ['junk'], flags: { read: true } })
  })
})
