import { describe, expect, it } from 'vitest'
import { createApprovals, memoryStore } from '../parts/approval'
import { createMemoryMailbox } from './memory-mail'
import { createMailDecisions } from './mail-decisions'
import type { Account, Folder, Message } from './model'

const account: Account = { id: 'a1', provider: 'fake', address: 'me@example.com', displayName: 'Me', aieliaMayRead: true, excludedFolders: [], excludedSenders: [] }
const folders = ['inbox', 'junk', 'archive', 'sent', 'drafts'].map((k) => ({ id: k, accountId: 'a1', providerId: k, name: k, kind: k }) as Folder)
const msg = (id: string): Message => ({
  id, accountId: 'a1', threadId: `t-${id}`, providerId: id, folderIds: ['inbox'], from: { address: 'a@x.com' }, to: [{ address: 'me@example.com' }], cc: [],
  subject: `S ${id}`, date: '2026-01-01T00:00:00Z', headers: {}, textBody: 'b', attachments: [], flags: { read: false, starred: false, draft: false },
})

function setup(permissions?: () => { move: boolean; send: boolean; delete: boolean }) {
  const box = createMemoryMailbox({ account, folders, messages: [msg('m1'), msg('m2')] })
  const d = createMailDecisions({ provider: () => box, ...(permissions ? { permissions } : {}) }, { names: { send: 'send', organise: 'organise', junkMove: 'junk', restore: 'restore' } })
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
