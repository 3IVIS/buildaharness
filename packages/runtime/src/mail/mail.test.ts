import { describe, expect, it } from 'vitest'
import { createMemoryMailbox } from './memory-mail'
import { documentItemSource, listAllItems } from './item-source'
import { mailSourceOf, mailThreadSource, mailWriterOf } from './mail-source'
import { GuardedProvider, DEFAULT_PERMISSIONS } from './guarded-provider'
import { EmailProviderError } from './provider'
import { createMemorySettingsStore } from '../parts/settings-store'
import { applyMailPrivacy, loadMailPrivacy, mayReadMessage, saveMailPrivacy } from './privacy'
import { fakeFs } from '../testkit/fs'
import type { Account, Folder, Message } from './model'

const account: Account = { id: 'a1', provider: 'fake', address: 'me@example.com', displayName: 'Me', aieliaMayRead: true, excludedFolders: [], excludedSenders: [] }
const folders: Folder[] = [
  { id: 'inbox', accountId: 'a1', providerId: 'inbox', name: 'Inbox', kind: 'inbox' } as Folder,
  { id: 'trash', accountId: 'a1', providerId: 'trash', name: 'Trash', kind: 'trash' } as Folder,
  { id: 'sent', accountId: 'a1', providerId: 'sent', name: 'Sent', kind: 'sent' } as Folder,
  { id: 'drafts', accountId: 'a1', providerId: 'drafts', name: 'Drafts', kind: 'drafts' } as Folder,
]
const msg = (id: string, thread: string, from: string, date: string, folder = 'inbox'): Message => ({
  id, accountId: 'a1', threadId: thread, providerId: id, folderIds: [folder], from: { address: from }, to: [{ address: 'me@example.com' }], cc: [],
  subject: `Subject ${thread}`, date, headers: {}, textBody: `body ${id}`, attachments: [], flags: { read: false, starred: false, draft: false },
})
const data = (acc: Account = account) => ({
  account: acc, folders,
  messages: [msg('m1', 't1', 'a@x.com', '2026-01-01T00:00:00Z'), msg('m2', 't2', 'b@y.com', '2026-01-02T00:00:00Z'), msg('m3', 't3', 'c@x.com', '2026-01-03T00:00:00Z')],
})

describe('mail contract over the in-memory mailbox', () => {
  it('lists threads newest first and pages them', async () => {
    const src = mailSourceOf(createMemoryMailbox(data()))
    const first = await src.listThreads('inbox', { limit: 2 })
    expect(first.items.map((t) => t.id)).toEqual(['t3', 't2'])
    const second = await src.listThreads('inbox', { limit: 2, pageToken: first.nextPageToken })
    expect(second.items.map((t) => t.id)).toEqual(['t1'])
    expect(second.nextPageToken).toBeUndefined()
  })

  it('the read side exposes nothing that changes mail', () => {
    const src = mailSourceOf(createMemoryMailbox(data())) as unknown as Record<string, unknown>
    for (const name of ['move', 'label', 'flag', 'markRead', 'createDraft', 'send', 'delete']) expect(src[name]).toBeUndefined()
  })

  it('reports changes from a token', async () => {
    const box = createMemoryMailbox(data())
    const { syncToken } = await box.listChanges()
    await box.markRead(['m1'], true)
    const set = await box.listChanges(syncToken)
    expect(set.changes).toEqual([{ type: 'upsert', messageId: 'm1' }])
    expect((await box.listChanges('garbage')).fullResyncNeeded).toBe(true)
  })

  it('refuses a missing message with not_found', async () => {
    await expect(createMemoryMailbox(data()).getMessage('nope')).rejects.toMatchObject({ code: 'not_found' })
  })
})

describe('the writer is guarded', () => {
  it('moves by default, refuses send and permanent delete, and nothing reaches the mailbox when refused', async () => {
    const box = createMemoryMailbox(data())
    const w = mailWriterOf(box, () => DEFAULT_PERMISSIONS)
    await w.move(['m1'], 'trash')
    expect((await box.getMessage('m1')).folderIds).toEqual(['trash'])
    const draft = await w.createDraft({ to: [{ address: 'z@z.com' }], subject: 's', textBody: 'b' })
    await expect(w.send(draft.id)).rejects.toBeInstanceOf(EmailProviderError)
    expect(box.sent).toHaveLength(0)
    await expect(w.delete(['m1'])).rejects.toMatchObject({ code: 'not_permitted' })
    expect(await box.getMessage('m1')).toBeTruthy()
  })

  it('reads the switches on every call', async () => {
    const box = createMemoryMailbox(data())
    let perms = { ...DEFAULT_PERMISSIONS }
    const g = new GuardedProvider(box, () => perms)
    perms = { ...perms, move: false }
    await expect(g.move(['m1'], 'trash')).rejects.toMatchObject({ code: 'not_permitted' })
    perms = { ...perms, move: true, send: true }
    const d = await g.createDraft({ to: [{ address: 'z@z.com' }], subject: 's', textBody: 'b' })
    await g.send(d.id)
    expect(box.sent).toHaveLength(1)
  })
})

describe('mailThreadSource: the privacy gate in front of an ItemSource', () => {
  it('lists nothing while the account is not switched on for reading', async () => {
    const src = mailThreadSource(mailSourceOf(createMemoryMailbox(data({ ...account, aieliaMayRead: false }))))
    expect((await src.list()).items).toEqual([])
    expect(await src.get('t1')).toBeUndefined()
  })

  it('leaves out threads from excluded senders, domains and folders', async () => {
    const acc = { ...account, excludedSenders: ['@y.com', 'c@x.com'] }
    const src = mailThreadSource(mailSourceOf(createMemoryMailbox(data(acc))))
    expect((await listAllItems(src)).map((t) => t.id)).toEqual(['t1'])
    expect(await src.get('t2')).toBeUndefined()
    expect((await src.get('t1'))?.id).toBe('t1')
    const byFolder = mailThreadSource(mailSourceOf(createMemoryMailbox(data({ ...account, excludedFolders: ['Inbox'] }))))
    expect((await byFolder.list()).items).toEqual([])
  })

  it('a thread with one excluded message is not given at all', async () => {
    const d = data({ ...account, excludedSenders: ['b@y.com'] })
    d.messages.push(msg('m4', 't1', 'b@y.com', '2026-01-04T00:00:00Z'))
    const src = mailThreadSource(mailSourceOf(createMemoryMailbox(d)))
    expect((await listAllItems(src)).map((t) => t.id)).toEqual(['t3'])
  })

  it('maps provider changes to item changes, and an unknown id is undefined', async () => {
    const box = createMemoryMailbox(data())
    const src = mailThreadSource(mailSourceOf(box))
    const { token } = await src.changes!()
    await box.markRead(['m2'], true)
    expect(await src.changes!(token)).toMatchObject({ changed: ['m2'], removed: [], fullResyncNeeded: false })
    expect(await src.get('nope')).toBeUndefined()
  })
})

describe('privacy settings and the gate', () => {
  it('default is off, saves and applies per account', async () => {
    const store = createMemorySettingsStore()
    expect((await loadMailPrivacy(store, 'a1')).aieliaMayRead).toBe(false)
    await saveMailPrivacy(store, 'a1', { aieliaMayRead: true, excludedFolders: [], excludedSenders: ['@y.com'] })
    const acc = applyMailPrivacy(account, await loadMailPrivacy(store, 'a1'))
    expect(mayReadMessage(acc, msg('m', 't', 'q@y.com', '2026-01-01T00:00:00Z'), folders)).toBe(false)
    expect(mayReadMessage(acc, msg('m', 't', 'q@x.com', '2026-01-01T00:00:00Z'), folders)).toBe(true)
  })
})

describe('documentItemSource: the folder is an ItemSource too', () => {
  it('lists and gets documents by id, and pages', async () => {
    const fs = fakeFs({ stat: true })
    for (const [n, t] of [['a', 'one'], ['b', 'two'], ['c', 'three']]) await fs.writeTextFile(`/w/${n}.md`, t!)
    const src = documentItemSource({ fs, root: '/w' })
    const first = await src.list({ limit: 2 })
    expect(first.items.map((d) => d.id)).toEqual(['a.md', 'b.md'])
    expect((await src.list({ limit: 2, pageToken: first.nextPageToken })).items.map((d) => d.id)).toEqual(['c.md'])
    expect((await src.get('b.md'))?.name).toBe('b.md')
  })
})
