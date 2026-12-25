import { describe, it, expect } from 'vitest'
import { resultOf } from '../shared-parts.js'
import { OfflineEmailSession } from './offline-session.js'
import { describeChange } from './action-log.js'
import { createMailboxEmailApp } from './app.js'
import { InMemoryEmailCache } from '../mail-contract.js'
import { FakeEmailProvider } from '../mail-testkit-contract.js'
import { syncAccount } from '../mail-contract.js'
import { generateSyntheticMailbox } from '../mail-testkit-contract.js'
import { EmailWorkbench } from './workbench.js'

const NOW = () => '2026-11-02T00:00:00.000Z'
const inboxIds = async (s: OfflineEmailSession): Promise<string[]> => (await s.provider.listMessages('fld-inbox', { limit: 100 })).items.map((m) => m.id)
const inFolder = async (s: OfflineEmailSession, folder: string): Promise<string[]> => (await s.provider.listMessages(folder, { limit: 100 })).items.map((m) => m.id)

async function session(): Promise<OfflineEmailSession> {
  const s = new OfflineEmailSession({ now: NOW })
  await s.review() // reads the sample into the cache
  return s
}

describe('organising through the screen interface', () => {
  it('is on the interface: organise and undoChange are described', async () => {
    const s = await session()
    const names = s.app.describe().actions.map((a) => a.name)
    expect(names).toContain('organise')
    expect(names).toContain('undoChange')
  })

  it('one message is changed at once, with an action id that undoChange puts back', async () => {
    const s = await session()
    const [id] = await inboxIds(s)
    const r = await resultOf(s.app.start('organise', { tool: 'mail_move', args: { messageIds: [id], folder: 'Projects' } }))
    expect(r).toMatchObject({ status: 'applied' })
    expect(r.decision).toBeUndefined()
    expect(await inFolder(s, 'fld-projects')).toContain(id)
    expect(r.actionId).toBeDefined()
    const lines = await resultOf(s.app.start('undoChange', { actionId: r.actionId }))
    expect(lines[0]).toMatch(/Undid .*1 message\(s\) restored/)
    expect(await inboxIds(s)).toContain(id)
  })

  it('several messages wait: the result carries the rows and a decision, and nothing moves until it is approved', async () => {
    const s = await session()
    const ids = (await inboxIds(s)).slice(0, 3)
    const r = await resultOf(s.app.start('organise', { tool: 'mail_move', args: { messageIds: ids, folder: 'Projects' } }))
    expect(r.status).toBe('preview')
    expect(r.preview?.rows.map((x) => x.messageId).sort()).toEqual([...ids].sort())
    expect(r.decision).toMatchObject({ summary: `move to fld-projects ${ids.length} message(s)`, reversible: true })
    expect(r.decision!.details).toContain(r.preview!.rows[0]!.subject)
    expect(await inFolder(s, 'fld-projects')).toEqual([])
    expect(await s.app.pending()).toHaveLength(1)
    const done = (await resultOf(s.app.resolve(r.decision!.id, { choice: 'approve', fingerprint: r.decision!.fingerprint }))) as { status: string; actionId?: string }
    expect(done.status).toBe('applied')
    expect((await inFolder(s, 'fld-projects')).sort()).toEqual([...ids].sort())
    const undone = await resultOf(s.app.start('undoChange', { actionId: done.actionId }))
    expect(undone[0]).toMatch(/3 message\(s\) restored/)
    expect(await inFolder(s, 'fld-projects')).toEqual([])
  })

  it('a declined preview changes nothing, and an approval with a stale fingerprint is refused', async () => {
    const s = await session()
    const ids = (await inboxIds(s)).slice(0, 2)
    const r = await resultOf(s.app.start('organise', { tool: 'mail_archive', args: { messageIds: ids } }))
    const bad = await s.app.resolve(r.decision!.id, { choice: 'approve', fingerprint: 'not-it' }).done
    expect(bad.status).toBe('failed')
    expect(await inFolder(s, 'fld-archive')).toEqual([])
    const no = await s.app.resolve(r.decision!.id, { choice: 'decline', fingerprint: r.decision!.fingerprint }).done
    expect(no.status).toBe('done')
    expect(await inFolder(s, 'fld-archive')).toEqual([])
    expect(await s.app.pending()).toEqual([])
  })

  it('refuses an unknown tool and a delete, and says so in words for a missing folder', async () => {
    const s = await session()
    const [id] = await inboxIds(s)
    await expect(resultOf(s.app.start('organise', { tool: 'mail_delete', args: { messageIds: [id] } }))).rejects.toThrow(/not valid/)
    expect(await resultOf(s.app.start('organise', { tool: 'mail_move', args: { messageIds: [id], folder: 'Trash' } }))).toMatchObject({ status: 'error', text: expect.stringMatching(/Trash is a delete/) })
    expect(await resultOf(s.app.start('organise', { tool: 'mail_move', args: { messageIds: [id], folder: 'Nowhere' } }))).toMatchObject({ status: 'error', text: expect.stringMatching(/No folder/) })
    expect(await inboxIds(s)).toContain(id)
  })

  it('each request is its own turn: two single changes in a row both run', async () => {
    const s = await session()
    const [a, b] = await inboxIds(s)
    expect((await resultOf(s.app.start('organise', { tool: 'mail_flag', args: { messageIds: [a] } }))).status).toBe('applied')
    expect((await resultOf(s.app.start('organise', { tool: 'mail_mark_read', args: { messageIds: [b] } }))).status).toBe('applied')
  })

  it('says nothing to undo when there is nothing', async () => {
    const s = await session()
    expect(await resultOf(s.app.start('undoChange', {}))).toEqual(['Nothing to undo.'])
  })

  it('describeChange words each kind of change', () => {
    expect(describeChange({ type: 'move', folderId: 'x' }, () => 'Projects')).toBe('move to Projects')
    expect(describeChange({ type: 'label', folderId: 'x', add: false })).toBe('remove the label x')
    expect(describeChange({ type: 'flag', starred: true })).toBe('star')
    expect(describeChange({ type: 'read', read: false })).toBe('mark as unread')
  })
})

describe('organising on a live mailbox', () => {
  it('is only there with a workbench, and a bulk change moves the mail after the person approves it', async () => {
    const provider = new FakeEmailProvider(generateSyntheticMailbox())
    const cache = new InMemoryEmailCache()
    await syncAccount(provider, cache)
    const bare = createMailboxEmailApp({ provider })
    expect(bare.describe().actions.map((a) => a.name)).toEqual(['search'])
    const wb = new EmailWorkbench({ provider, cache, model: async () => '{}', now: NOW, window: 'all' })
    await wb.refresh()
    const app = createMailboxEmailApp({ provider, workbench: wb })
    expect(app.describe().actions.map((a) => a.name)).toEqual(expect.arrayContaining(['organise', 'undoChange']))
    const ids = (await provider.listMessages('fld-inbox', { limit: 100 })).items.slice(0, 2).map((m) => m.id)
    const r = await resultOf(app.start('organise', { tool: 'mail_move', args: { messageIds: ids, folder: 'Projects' } }))
    expect(r.status).toBe('preview')
    expect((await provider.listMessages('fld-projects', { limit: 100 })).items).toEqual([])
    await resultOf(app.resolve(r.decision!.id, { choice: 'approve', fingerprint: r.decision!.fingerprint }))
    expect((await provider.listMessages('fld-projects', { limit: 100 })).items.map((m) => m.id).sort()).toEqual([...ids].sort())
    expect((await resultOf(app.start('undoChange', {})))[0]).toMatch(/2 message\(s\) restored/)
  })
})
