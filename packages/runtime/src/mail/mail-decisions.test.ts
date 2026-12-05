import { describe, expect, it } from 'vitest'
import { createApprovals, memoryStore } from '../parts/approval'
import { createMemoryMailbox } from './memory-mail'
import { createMailDecisions, type MailDecisionsOptions } from './mail-decisions'
import { InMemoryAdapter } from '../memory/in-memory'
import { mailThreadSource, mailSourceOf } from './mail-source'
import type { Account, Folder, Message } from './model'

const account: Account = { id: 'a1', provider: 'fake', address: 'me@example.com', displayName: 'Me', aieliaMayRead: true, excludedFolders: [], excludedSenders: [] }
const folders = ['inbox', 'junk', 'archive', 'sent', 'drafts'].map((k) => ({ id: k, accountId: 'a1', providerId: k, name: k, kind: k }) as Folder)
const msg = (id: string): Message => ({
  id, accountId: 'a1', threadId: `t-${id}`, providerId: id, folderIds: ['inbox'], from: { address: 'a@x.com' }, to: [{ address: 'me@example.com' }], cc: [],
  subject: `S ${id}`, date: '2026-01-01T00:00:00Z', headers: {}, textBody: 'b', attachments: [], flags: { read: false, starred: false, draft: false },
})

function setup(permissions?: () => { move: boolean; send: boolean; delete: boolean }, extra: Partial<MailDecisionsOptions> = {}) {
  const box = createMemoryMailbox({ account, folders, messages: [msg('m1'), msg('m2')] })
  const d = createMailDecisions({ provider: () => box, ...(permissions ? { permissions } : {}) }, { names: { send: 'send', organise: 'organise', junkMove: 'junk', restore: 'restore' }, ...extra })
  const approvals = createApprovals({ kinds: d.kinds, store: memoryStore() })
  return { box, d, approvals, stager: { stage: (k: string, p: unknown) => approvals.stage(k, p) } }
}

describe('mail decisions', () => {
  it('organise is staged, shown, and moves only on approval; restore puts it back', async () => {
    const { box, d, approvals, stager } = setup()
    expect(await d.organise(stager, { messageIds: 'm1, m2', change: 'archive' })).toEqual({ staged: true, count: 2 })
    expect((await box.getMessage('m1')).folderIds).toEqual(['inbox'])
    const [p] = await approvals.list()
    expect(p!.shown.summary).toBe('move to archive 2 message(s)')
    const r = await approvals.approve(p!.id, p!.fingerprint)
    expect(r.status).toBe('applied')
    expect((await box.getMessage('m1')).folderIds).toEqual(['archive'])
    expect(await d.restore(stager, {})).toEqual({ staged: true, count: 2 })
    const [q] = (await approvals.list())
    await approvals.approve(q!.id, q!.fingerprint)
    expect((await box.getMessage('m2')).folderIds).toEqual(['inbox'])
    expect(await d.restore(stager, {})).toMatchObject({ staged: false })
  })
  it('junk_move finds the junk folder; a missing message stages nothing', async () => {
    const { box, d, approvals, stager } = setup()
    expect(await d.junkMove(stager, { messageIds: 'nope' })).toMatchObject({ staged: false })
    expect(await d.junkMove(stager, { messageIds: 'm1' })).toEqual({ staged: true, count: 1 })
    const [p] = await approvals.list()
    expect(p!.shown.summary).toBe('Move 1 message(s) to Junk')
    await approvals.approve(p!.id, p!.fingerprint)
    expect((await box.getMessage('m1')).folderIds).toEqual(['junk'])
  })
  it('send: a gap is refused at staging; with the send switch off an approval does not send; with it on it does', async () => {
    const off = setup()
    expect(await off.d.send(off.stager, { to: 'x@y.org', subject: 's', body: 'a [[GAP: when?]]' })).toMatchObject({ staged: false })
    expect(await off.d.send(off.stager, { to: 'x@y.org', subject: 's', body: 'hello' })).toEqual({ staged: true, count: 1 })
    const [p] = await off.approvals.list()
    const refused = await off.approvals.approve(p!.id, p!.fingerprint)
    expect(refused.status).not.toBe('applied')
    expect(off.box.sent).toHaveLength(0)
    const on = setup(() => ({ move: true, send: true, delete: false }))
    await on.d.send(on.stager, { to: 'x@y.org', subject: 's', body: 'hello' })
    const [q] = await on.approvals.list()
    expect((await on.approvals.approve(q!.id, q!.fingerprint)).status).toBe('applied')
    expect(on.box.sent).toHaveLength(1)
  })
})

describe('mail decisions: R2 R3 R4 and a kept log', () => {
  it('R2 immediate restore puts the change back at once', async () => {
    const { box, d, approvals, stager } = setup(undefined, { immediateRestore: true })
    await d.organise(stager, { messageIds: 'm1, m2', change: 'archive' })
    const [p] = await approvals.list()
    await approvals.approve(p!.id, p!.fingerprint)
    const r = await d.restore(stager, {})
    expect(r).toMatchObject({ staged: false, applied: true, count: 2 })
    expect(await approvals.list()).toHaveLength(0)
    expect((await box.getMessage('m1')).folderIds).toEqual(['inbox'])
    expect(await d.restore(stager, {})).toMatchObject({ staged: false, reason: 'There is no change to put back.' })
  })
  it('R3 one message applies at once when asked to, a bulk change still stages; R4 lists it', async () => {
    let on = false
    const { box, d, approvals, stager } = setup(undefined, { applyWithoutAsking: async () => on })
    expect(await d.organise(stager, { messageIds: 'm1', change: 'archive' })).toEqual({ staged: true, count: 1 })
    await approvals.reject((await approvals.list())[0]!.id)
    on = true
    const r = await d.organise(stager, { messageIds: 'm2', change: 'archive' })
    expect(r).toMatchObject({ staged: false, applied: true, count: 1, reason: expect.stringContaining('mail_move changed 1 message(s)') })
    expect((await box.getMessage('m2')).folderIds).toEqual(['archive'])
    expect(await d.organise(stager, { messageIds: 'm1, m2', change: 'read' })).toMatchObject({ staged: true })
    const log = await d.changes()
    expect(log).toHaveLength(1)
    expect(log[0]!.entries[0]!.messageId).toBe('m2')
    expect(await d.restore(stager, {})).toMatchObject({ staged: true })
  })
  it('a log store keeps the log, the undone marks and the counter across sessions', async () => {
    const store = new InMemoryAdapter()
    const a = setup(undefined, { logStore: store, immediateRestore: true })
    await a.d.junkMove(a.stager, { messageIds: 'm1' })
    const [p] = await a.approvals.list()
    await a.approvals.approve(p!.id, p!.fingerprint)
    await a.d.restore(a.stager, {})
    const b = createMailDecisions({ provider: () => a.box }, { names: { organise: 'organise', restore: 'restore' }, logStore: store })
    const log = await b.changes()
    expect(log.map((x) => [x.id, Boolean(x.undoneAt)])).toEqual([['act-1', true]])
    const approvals = createApprovals({ kinds: b.kinds, store: memoryStore() })
    await b.organise({ stage: (k, q) => approvals.stage(k, q) }, { messageIds: 'm2', change: 'read' })
    const [q] = await approvals.list()
    await approvals.approve(q!.id, q!.fingerprint)
    expect((await b.changes()).map((x) => x.id)).toEqual(['act-2', 'act-1'])
  })
})

describe('mailThreadSource exceptKinds (R1)', () => {
  it('lists every folder but the kinds named, each thread once, one token over the merge', async () => {
    const m = (id: string, f: string[]): Message => ({ ...msg(id), folderIds: f })
    const box = createMemoryMailbox({ account, folders, messages: [m('a', ['inbox']), m('b', ['archive']), m('c', ['inbox', 'archive']), m('d', ['sent']), m('e', ['junk'])] })
    const src = mailThreadSource(mailSourceOf(box), { exceptKinds: ['sent', 'drafts', 'trash', 'junk'] })
    const seen: string[] = []
    let token: string | undefined
    let pages = 0
    do {
      const page = await src.list(token ? { pageToken: token, limit: 1 } : { limit: 1 })
      seen.push(...page.items.map((t) => t.id))
      token = page.nextPageToken
      pages++
    } while (token && pages < 20)
    expect(seen.sort()).toEqual(['t-a', 't-b', 't-c'])
  })
})
