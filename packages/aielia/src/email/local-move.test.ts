import { describe, it, expect } from 'vitest'
import { EmailActionLog, applyChange, undoAction, type ActionContext } from './action-log.js'
import { InMemoryEmailCache } from './cache.js'
import { FIXTURE_LOCAL_ACCOUNT, FixtureLocalSource } from './local-fixture-source.js'
import { LocalMailProvider, type LocalMailActions } from './providers/local-mail.js'
import { GuardedProvider, DEFAULT_PERMISSIONS } from './guarded-provider.js'
import { generateSyntheticMailbox } from './synthetic-mailbox.js'
import type { Account } from './model.js'

const account: Account = { id: 'local:a', provider: 'apple_mail', address: 'owner@example.org', displayName: 'Mail', aieliaMayRead: true, excludedFolders: [], excludedSenders: [] }

/** Mail as it behaves on a server account: a moved message gets a new row, written a moment after the script returns. */
async function setup(opts: { failAfter?: number; late?: boolean } = {}) {
  const source = new FixtureLocalSource(generateSyntheticMailbox({ seed: 2 }))
  const boxes = await source.mailboxes()
  const pending: Array<() => void> = []
  const actions: LocalMailActions = {
    async move(refs, destPath) {
      const dest = boxes.find((b) => b.path.join('/') === destPath.join('/'))!.rowid
      for (const [i, r] of refs.entries()) {
        if (opts.failAfter !== undefined && i >= opts.failAfter) throw new Error('Mail stopped answering')
        const write = () => { source.moveAsNewRow(r.rowid, dest) }
        if (opts.late) pending.push(write); else write()
      }
    },
    async setRead() {}, async setFlagged() {}, async createDraft() {},
  }
  const inner = new LocalMailProvider({ account, source, localAccountId: FIXTURE_LOCAL_ACCOUNT, actions })
  const provider = new GuardedProvider(inner, () => DEFAULT_PERMISSIONS)
  const folders = await provider.listFolders()
  const inbox = folders.find((f) => f.kind === 'inbox')!
  const other = folders.find((f) => f.kind !== 'inbox' && f.kind !== 'drafts' && f.kind !== 'trash')!
  const cache = new InMemoryEmailCache()
  const two = (await provider.listMessages(inbox.id, { limit: 2 })).items
  await cache.upsertMessages(two)
  const ctx: ActionContext = { cache, provider, log: new EmailActionLog(), settle: { attempts: 3, delayMs: 1, sleep: async () => { pending.splice(0).forEach((w) => w()) } } }
  const folderOf = async (header: string, folderId: string) => provider.locateMoved!({ messageIdHeader: header, date: two.find((m) => m.headers['message-id'] === header)!.date }, folderId)
  return { ctx, cache, provider, inbox, other, two, folderOf }
}

describe('moving mail kept by Apple Mail, where a moved message gets a new id', () => {
  for (const late of [false, true]) {
    it(`logs the new id and undo puts the mail back (${late ? 'store written late' : 'store written at once'})`, async () => {
      const { ctx, cache, inbox, other, two, folderOf } = await setup({ late })
      const action = (await applyChange(ctx, { type: 'move', folderId: other.id }, two.map((m) => m.id), { confirmed: true }))!
      expect(action.entries.map((e) => e.messageId)).not.toContain(two[0]!.id)
      expect(action.entries.map((e) => e.after.folderIds)).toEqual([[other.id], [other.id]])
      expect(await cache.getMessage(two[0]!.id)).toBeUndefined()
      const undone = await undoAction(ctx, action.id)
      expect(undone.conflicts).toEqual([])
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
    expect(ctx.log.list()).toEqual([])
  })
})
