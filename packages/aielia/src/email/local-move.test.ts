import { describe, it, expect } from 'vitest'
import { EmailActionLog, applyChange, undoAction, type ActionContext } from './action-log.js'
import { InMemoryEmailCache } from '../mail-contract.js'
import { FIXTURE_LOCAL_ACCOUNT, FixtureLocalSource } from '../mail-testkit-contract.js'
import { LocalMailProvider, type LocalMailActions } from '../mail-contract.js'
import { GuardedProvider, DEFAULT_PERMISSIONS } from '../mail-contract.js'
import { EmailWorkbench } from './workbench.js'
import type { MovePlan } from '../mail-contract.js'
import { generateSyntheticMailbox } from '../mail-testkit-contract.js'
import { AppleMailActions, US, bareMessageId, base64ToUtf8, utf8ToBase64 } from '../mail-contract.js'
import type { Account } from '../mail-contract.js'

const account: Account = { id: 'local:a', provider: 'apple_mail', address: 'owner@example.org', displayName: 'Mail', aieliaMayRead: true, excludedFolders: [], excludedSenders: [] }

/** Mail as it behaves on a server account: a moved message gets a new row, written a moment after the script returns. */
async function setup(opts: { failAfter?: number; late?: boolean; apple?: boolean } = {}) {
  const source = new FixtureLocalSource(generateSyntheticMailbox({ seed: 2 }))
  const boxes = await source.mailboxes()
  const pending: Array<() => void> = []
  const calls: number[] = []
  const actions: LocalMailActions = {
    async move(refs, destPath) {
      calls.push(refs.length)
      const dest = boxes.find((b) => b.path.join('/') === destPath.join('/'))!.rowid
      for (const [i, r] of refs.entries()) {
        if (opts.failAfter !== undefined && i >= opts.failAfter) throw new Error('Mail stopped answering')
        const write = () => { source.moveAsNewRow(r.rowid, dest) }
        if (opts.late) pending.push(write); else write()
      }
    },
    async setRead() {}, async setFlagged() {}, async createDraft() {},
  }
  // Or the real Apple Mail adapter, over a stand-in for the script: Mail finds a message by the Message-ID it is given.
  const known = new Map<string, number>()
  const apple = new AppleMailActions({
    async run(_kind, args) {
      const dest = boxes.find((b) => b.path.join(US) === args[2])!.rowid
      const ids = args.slice(3)
      calls.push(ids.length)
      for (const id of ids) source.moveAsNewRow(known.get(id)!, dest)
      return `ok:${ids.length}:0`
    },
  })
  const inner = new LocalMailProvider({ account, source, localAccountId: FIXTURE_LOCAL_ACCOUNT, actions: opts.apple ? apple : actions })
  const provider = new GuardedProvider(inner, () => DEFAULT_PERMISSIONS)
  const folders = await provider.listFolders()
  const inbox = folders.find((f) => f.kind === 'inbox')!
  const other = folders.find((f) => f.kind !== 'inbox' && f.kind !== 'drafts' && f.kind !== 'trash')!
  const cache = new InMemoryEmailCache()
  const two = (await provider.listMessages(inbox.id, { limit: 2 })).items
  await cache.upsertMessages(two)
  for (const m of two) known.set(bareMessageId(m.headers['message-id']!), Number(m.id.slice(1)))
  const ctx: ActionContext = { cache, provider, log: new EmailActionLog(), settle: { attempts: 3, delayMs: 1, sleep: async () => { pending.splice(0).forEach((w) => w()) } } }
  const folderOf = async (header: string, folderId: string) => provider.locateMoved!({ messageIdHeader: header, date: two.find((m) => m.headers['message-id'] === header)!.date }, folderId)
  await cache.upsertFolders(folders)
  await cache.upsertThreads(await Promise.all([...new Set(two.map((m) => m.threadId))].map(async (t) => (await provider.getThread(t)).thread)))
  const relearn = async (folderId: string) => {
    for (const m of (await provider.listMessages(folderId, { limit: 200 })).items) {
      const id = m.headers['message-id']
      if (id && known.has(bareMessageId(id))) known.set(bareMessageId(id), Number(m.id.slice(1)))
    }
  }
  return { relearn, source, ctx, cache, provider, inbox, other, two, folderOf, calls }
}

describe('moving mail kept by Apple Mail, where a moved message gets a new id', () => {
  for (const late of [false, true]) {
    it(`logs the new id and undo puts the mail back (${late ? 'store written late' : 'store written at once'})`, async () => {
      const { ctx, cache, inbox, other, two, folderOf, calls } = await setup({ late })
      const action = (await applyChange(ctx, { type: 'move', folderId: other.id }, two.map((m) => m.id), { confirmed: true }))!
      expect(action.entries.map((e) => e.messageId)).not.toContain(two[0]!.id)
      expect(action.entries.map((e) => e.after.folderIds)).toEqual([[other.id], [other.id]])
      expect(await cache.getMessage(two[0]!.id)).toBeUndefined()
      const undone = await undoAction(ctx, action.id)
      expect(undone.conflicts).toEqual([])
      // One call out and one back, not one per message.
      expect(calls).toEqual([2, 2])
      for (const m of two) {
        expect(await folderOf(m.headers['message-id']!, inbox.id)).toBeDefined()
        expect(await folderOf(m.headers['message-id']!, other.id)).toBeUndefined()
      }
    })
  }
  it('a move that fails part way logs what did move, so it can be undone', async () => {
    const { ctx, inbox, other, two, folderOf } = await setup({ failAfter: 1 })
    const err = await applyChange(ctx, { type: 'move', folderId: other.id }, two.map((m) => m.id), { confirmed: true }).catch((e) => e)
    expect(err.code).toBe('partial')
    expect(err.action.entries).toHaveLength(1)
    expect((await undoAction(ctx, err.action.id)).conflicts).toEqual([])
    for (const m of two) expect(await folderOf(m.headers['message-id']!, inbox.id)).toBeDefined()
  })
  it('a move that fails before anything happens logs nothing and says why', async () => {
    const { ctx, other, two } = await setup({ failAfter: 0 })
    await expect(applyChange(ctx, { type: 'move', folderId: other.id }, two.map((m) => m.id), { confirmed: true })).rejects.toThrow('Mail stopped answering')
    expect(await ctx.log.list()).toEqual([])
  })
})

describe('confirmed filing moves through the workbench', () => {
  async function bench(permissions = DEFAULT_PERMISSIONS, opts: { apple?: boolean } = {}) {
    const s = await setup(opts)
    const provider = permissions === DEFAULT_PERMISSIONS ? s.provider : new GuardedProvider(s.provider, () => permissions)
    const wb = new EmailWorkbench({ provider, cache: s.cache, model: async () => '{}', settle: s.ctx.settle! })
    await wb.refresh()
    const threadIds = [...new Set(s.two.map((m) => m.threadId))]
    const plan: MovePlan = { moves: [{ folderId: s.other.id, folder: s.other.name, threadIds }], needsFolder: [], staying: 0, total: threadIds.length }
    return { ...s, wb, plan, threadIds }
  }
  it('moves the inbox messages of the confirmed threads, takes them out of the inbox view, and undo brings them back', async () => {
    const { wb, plan, threadIds, folderOf, two, inbox, other } = await bench()
    expect(wb.inboxThreads()).toHaveLength(threadIds.length)
    const report = await wb.moveFiled(plan)
    expect(report.error).toBeUndefined()
    expect(report.total).toBe(2)
    expect(wb.inboxThreads()).toHaveLength(0)
    expect(await wb.undoMoves(report.actionIds)).toEqual({ restored: 2, left: 0 })
    expect(wb.inboxThreads()).toHaveLength(threadIds.length)
    for (const m of two) {
      expect(await folderOf(m.headers['message-id']!, inbox.id)).toBeDefined()
      expect(await folderOf(m.headers['message-id']!, other.id)).toBeUndefined()
    }
  })
  /** A row with no Message-ID in the program's index; `alsoInFile` removes it from the message itself too. */
  function withoutId(source: FixtureLocalSource, header: string, alsoInFile: boolean): void {
    const read = source.message.bind(source), body = source.body.bind(source), list = source.messages.bind(source)
    const strip = <T extends { messageIdHeader?: string | null }>(r: T): T => (r.messageIdHeader === header ? { ...r, messageIdHeader: null } : r)
    source.message = async (rowid) => { const r = await read(rowid); return r ? strip(r) : r }
    source.messages = async (f) => { const p = await list(f); return { ...p, items: p.items.map(strip) } }
    if (alsoInFile) source.body = async (rowid) => {
      const b = await body(rowid)
      const raw = base64ToUtf8(b.rawBase64)
      return raw.includes(header) ? { ...b, rawBase64: utf8ToBase64(raw.replace(/^Message-ID:.*\r\n/im, '')) } : b
    }
  }
  it('takes the Message-ID from the message itself when the index has none, and undo still finds it', async () => {
    const s = await bench(DEFAULT_PERMISSIONS, { apple: true })
    withoutId(s.source, s.two[0]!.headers['message-id']!, false)
    const report = await s.wb.moveFiled(s.plan)
    expect(report.error).toBeUndefined()
    expect(report.total).toBe(2)
    await s.relearn(s.other.id)
    expect(await s.wb.undoMoves(report.actionIds)).toEqual({ restored: 2, left: 0 })
  })
  it('a message with no Message-ID anywhere is left and counted, and the others are moved', async () => {
    const s = await bench(DEFAULT_PERMISSIONS, { apple: true })
    withoutId(s.source, s.two[0]!.headers['message-id']!, true)
    const report = await s.wb.moveFiled(s.plan)
    expect(report.total).toBe(1)
    expect(report.error).toBe('1 message has no Message-ID, so Mail cannot be asked to change it. It was left as it is.')
    await s.relearn(s.other.id)
    expect(await s.wb.undoMoves(report.actionIds)).toEqual({ restored: 1, left: 0 })
  })
  it('with the move switch off nothing moves and the reason is reported', async () => {
    const { wb, plan, folderOf, two, inbox } = await bench({ move: false, send: false, delete: false })
    const report = await wb.moveFiled(plan)
    expect(report).toMatchObject({ total: 0, actionIds: [] })
    expect(report.error).toMatch(/switched off/)
    expect(await folderOf(two[0]!.headers['message-id']!, inbox.id)).toBeDefined()
  })
})
