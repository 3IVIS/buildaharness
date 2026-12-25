import { describe, it, expect } from 'vitest'
import { resultOf } from '../shared-parts.js'
import { OfflineEmailSession } from './offline-session.js'
import { InMemoryEmailCache } from '../mail-contract.js'
import { FakeEmailProvider } from '../mail-testkit-contract.js'
import { syncAccount } from '../mail-contract.js'
import { EmailActionLog, applyChange, describeChange, previewChange, applyToState, type ActionContext } from './action-log.js'
import { SendCoordinator, fingerprintMessage, MAYBE_SENT_WARNING, type StagedMessage } from './send.js'
import { formatEmailApprovalReason } from '../email.js'
import { checkOutgoingText } from '../mail-contract.js'

/**
 * Golden pins for the shapes a person's open approval and the stored change log hold: what the old Email code produced for the organise
 * and send decisions. They stay as written when the code moves into the shared mail parts (mail_change, mail_send).
 */
const NOW = () => '2026-11-02T00:00:00.000Z'

describe('send fingerprint and approval text', () => {
  const m: StagedMessage = { threadId: 't1', to: [{ address: 'B@x.org' }, { address: 'a@x.org' }], cc: [{ address: 'C@x.org' }], bcc: [], subject: 'Hi', textBody: 'Body' }
  it('the fingerprint is one JSON array: thread, sorted lower-cased to/cc/bcc, subject, text', () => {
    expect(fingerprintMessage(m)).toBe('["t1",["a@x.org","b@x.org"],["c@x.org"],[],"Hi","Body"]')
    expect(fingerprintMessage({ ...m, threadId: undefined })).toBe('[null,["a@x.org","b@x.org"],["c@x.org"],[],"Hi","Body"]')
  })
  it('the approval text and the staged fingerprint token after a failed send', async () => {
    const p = new FakeEmailProvider()
    const c = new SendCoordinator(p)
    const s = await c.stage({ to: [{ address: 'new@example.org' }], cc: [], bcc: [{ address: 'b@example.org' }], subject: 'S', textBody: 'T' })
    expect(s.fingerprint).toBe('[null,["new@example.org"],[],["b@example.org"],"S","T"]')
    expect(s.approvalText).toBe('Proposes sending an email:\n  To: new@example.org\n  Bcc: b@example.org\n  Subject: S\n\nT')
    expect(s.approvalText).toBe(formatEmailApprovalReason({ to: 'new@example.org', bcc: 'b@example.org', subject: 'S', body: 'T' }))
    expect(s.warnings).toEqual([])
    expect(s.id).toBe('send-1')
  })
  it('an off-thread recipient is warned about, and the decision shape of the send kind holds', async () => {
    const p = new FakeEmailProvider()
    const first = (await p.listMessages('fld-inbox', { limit: 1 })).items[0]!
    const c = new SendCoordinator(p)
    const s = await c.stage({ threadId: first.threadId, to: [{ address: 'stranger@example.org' }], cc: [], bcc: [], subject: 'S', textBody: 'T' })
    expect(s.warnings).toEqual(['stranger@example.org was not on this thread'])
    expect(s.approvalText).toContain('  WARNING: stranger@example.org was not on this thread')
    expect(MAYBE_SENT_WARNING).toBe('The last attempt to send this failed part way: it may already have been sent. Check the Sent folder before approving again.')
  })
  it('the outgoing text check keeps its codes and words', () => {
    expect(checkOutgoingText('s', 'x [[GAP: when?]] y')).toEqual({ code: 'unfilled_gap', message: 'The message still has a gap to fill in: when? Fill it in or remove it before sending.' })
    expect(checkOutgoingText('s', 'x [unverified: no]')?.code).toBe('unverified_text')
    expect(checkOutgoingText('s', 'fine')).toBeUndefined()
  })
})

describe('organise preview, log record and decision shapes', () => {
  async function setup(): Promise<{ ctx: ActionContext; ids: string[] }> {
    const p = new FakeEmailProvider()
    const c = new InMemoryEmailCache()
    await syncAccount(p, c)
    const ids = (await c.queryMessages({ folderId: 'fld-inbox' }, { offset: 0, limit: 1000 })).items.slice(0, 2).map((x) => x.id)
    return { ctx: { cache: c, provider: p, log: new EmailActionLog(), now: () => '2026-11-13T00:00:00.000Z' }, ids }
  }
  it('describeChange and applyToState', () => {
    expect(describeChange({ type: 'move', folderId: 'f' }, () => 'Projects')).toBe('move to Projects')
    expect(describeChange({ type: 'label', folderId: 'f', add: false })).toBe('remove the label f')
    expect(describeChange({ type: 'flag', starred: false })).toBe('remove the star from')
    expect(describeChange({ type: 'read', read: true })).toBe('mark as read')
    expect(applyToState({ folderIds: ['a'], read: false, starred: false }, { type: 'move', folderId: 'b' })).toEqual({ folderIds: ['b'], read: false, starred: false })
  })
  it('the preview rows hold before, after and a locator; more than one message needs confirmation', async () => {
    const { ctx, ids } = await setup()
    const pv = await previewChange(ctx, { type: 'move', folderId: 'fld-projects' }, [...ids, 'nope'])
    expect(Object.keys(pv).sort()).toEqual(['change', 'missing', 'needsConfirmation', 'overCeiling', 'rows', 'unchanged'])
    expect(pv.missing).toEqual(['nope'])
    expect(pv.needsConfirmation).toBe(true)
    expect(pv.overCeiling).toBe(false)
    expect(Object.keys(pv.rows[0]!).sort()).toEqual(['after', 'before', 'locator', 'messageId', 'subject'])
    expect(pv.rows[0]!.before.folderIds).toEqual(['fld-inbox'])
    expect(pv.rows[0]!.after.folderIds).toEqual(['fld-projects'])
    expect(Object.keys(pv.rows[0]!.locator ?? {}).every((k) => k === 'messageIdHeader' || k === 'date')).toBe(true)
  })
  it('the stored record: store prefix, kind, label JSON, entries with before and after', async () => {
    const { ctx, ids } = await setup()
    const a = await applyChange(ctx, { type: 'flag', starred: true }, [ids[0]!])
    expect(a).toMatchObject({ id: 'act-1', accountId: ctx.provider.account.id, change: { type: 'flag', starred: true }, at: '2026-11-13T00:00:00.000Z' })
    const stored = await ctx.log.store.list()
    expect(stored).toHaveLength(1)
    const rec = stored[0] as unknown as { actionId: string; kind: string; label: string; status: string; entries: Array<{ id: string; before: unknown; after: unknown }> }
    expect(rec.kind).toBe('mail')
    expect(rec.status).toBe('applied')
    expect(JSON.parse(rec.label)).toEqual({ accountId: ctx.provider.account.id, change: { type: 'flag', starred: true } })
    expect(rec.entries[0]!.after).toMatchObject({ starred: true })
    expect(rec.entries[0]!.before).toMatchObject({ starred: false })
  })
  it('organise decision: summary, details, reversible and the staged fingerprint are as before', async () => {
    const s = new OfflineEmailSession({ now: NOW })
    await s.review()
    const ids = (await s.provider.listMessages('fld-inbox', { limit: 100 })).items.map((m) => m.id).slice(0, 3)
    const r = await resultOf(s.app.start('organise', { tool: 'mail_move', args: { messageIds: ids, folder: 'Projects' } }))
    expect(r.decision).toMatchObject({ summary: 'move to fld-projects 3 message(s)', reversible: true })
    expect(typeof r.decision!.fingerprint).toBe('string')
    expect(r.decision!.details!.split('\n')).toEqual(r.preview!.rows.map((x) => x.subject))
    expect(Object.keys(r.preview!.rows[0]!).sort()).toEqual(['after', 'before', 'locator', 'messageId', 'subject'])
  })
})
