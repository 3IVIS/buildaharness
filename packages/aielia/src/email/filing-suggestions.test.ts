import { describe, expect, it } from 'vitest'
import { FILING_SYSTEM_PROMPT, informativeVerdict, parseFilingAnswer, suggestFiling } from './filing-suggestions.js'
import type { Folder, Message, Triage } from '../mail-contract.js'

const folder = (id: string, name: string, kind: Folder['kind']): Folder => ({ id, accountId: 'a', name, kind } as Folder)
const folders = [folder('inbox', 'Inbox', 'inbox'), folder('fin', 'Finance', 'custom'), folder('arc', 'Archive', 'archive'), folder('junk', 'Junk', 'junk'), folder('trash', 'Trash', 'trash')]
const msg = (id: string, thread: string, from = 'news@shop.com'): Message => ({
  id, threadId: thread, accountId: 'a', from: { address: from }, to: [{ address: 'me@x.com' }], cc: [], date: '2026-11-01T00:00:00.000Z', subject: `S ${thread}`, textBody: 'hello',
  folderIds: ['inbox'], flags: { read: false, starred: false }, attachments: [],
} as unknown as Message)
const tri = (p: Partial<Triage> = {}): Triage => ({ threadId: 't', category: 'receipt', needsReply: false, priority: 'low', urgency: 'none', reason: 'r', userOverridden: false, triagedAt: '2026-11-01T00:00:00.000Z', ...p } as Triage)

describe('informativeVerdict', () => {
  it('accepts a plain notification and refuses anything that needs the user', () => {
    const m = [msg('1', 't')]
    expect(informativeVerdict(m, tri(), ['me@x.com']).informative).toBe(true)
    for (const [p, reason] of [[{ needsReply: true }, 'needs_reply'], [{ dueDate: '2026-12-01T00:00:00.000Z' }, 'deadline'], [{ urgency: 'now' }, 'urgent'], [{ category: 'calendar' }, 'calendar'], [{ waitingOn: { address: 'a@b.c' } }, 'waiting_on']] as const) {
      expect(informativeVerdict(m, tri(p as Partial<Triage>), ['me@x.com'])).toEqual({ informative: false, reason })
    }
    expect(informativeVerdict(m, undefined, [])).toEqual({ informative: false, reason: 'not_reviewed' })
    expect(informativeVerdict([msg('2', 't', 'me@x.com')], tri(), ['ME@x.com'])).toEqual({ informative: false, reason: 'you_wrote_in_thread' })
  })
})

describe('parseFilingAnswer', () => {
  const ids = new Set(['a', 'b', 'c', 'd'])
  it('keeps real folders, allows a valid new name, and drops invented or forbidden destinations', () => {
    const r = parseFilingAnswer(JSON.stringify({ filing: [
      { threadId: 'a', folder: 'finance', reason: 'bills' },
      { threadId: 'b', folder: 'Travel', isNew: true, reason: 'trips' },
      { threadId: 'c', folder: 'Trash', isNew: true, reason: 'x' },
      { threadId: 'd', folder: 'Invented', reason: 'x' },
      { threadId: 'zzz', folder: 'Finance', reason: 'not in batch' },
    ] }), ids, folders)
    expect(r.get('a')?.folder?.id).toBe('fin')
    expect(r.get('b')).toMatchObject({ newName: 'Travel' })
    expect(r.get('c')).toMatchObject({ folder: undefined }); expect(r.get('c')?.newName).toBeUndefined()
    expect(r.get('d')?.folder).toBeUndefined(); expect(r.get('d')?.newName).toBeUndefined()
    expect(r.has('zzz')).toBe(false)
  })
  it('garbage gives nothing', () => { expect(parseFilingAnswer('nope', ids, folders).size).toBe(0) })
})

describe('suggestFiling', () => {
  it('only asks about informative threads, groups by destination and never moves anything', async () => {
    const items = [
      { thread: { id: 't1', subject: 'Receipt', lastMessageAt: '2026-11-01T00:00:00.000Z' }, messages: [msg('1', 't1')] },
      { thread: { id: 't2', subject: 'Please reply', lastMessageAt: '2026-11-01T00:00:00.000Z' }, messages: [msg('2', 't2')] },
    ] as never
    const records: Record<string, Triage> = { t1: tri({ threadId: 't1' }), t2: tri({ threadId: 't2', needsReply: true }) }
    const seen: string[] = []
    const v = await suggestFiling(items, async (id) => records[id], {
      account: { aieliaMayRead: true, excludedFolders: [], excludedSenders: [], address: 'me@x.com' }, folders, all: [],
      model: async (system, user) => { expect(system).toBe(FILING_SYSTEM_PROMPT); seen.push(user); return JSON.stringify({ filing: [{ threadId: 't1', folder: 'Finance', reason: 'receipt' }] }) },
    }, 30)
    expect(seen).toHaveLength(1)
    expect(seen[0]).not.toContain('t2')
    expect(v).toMatchObject({ threads: 2, informative: 1, needAction: 1, undecided: 0 })
    expect(v.groups).toEqual([{ folder: 'Finance', folderId: 'fin', isNew: false, rows: [{ threadId: 't1', subject: 'Receipt', sender: 'news@shop.com', reason: 'receipt' }] }])
  })
  it('a failing model leaves the threads undecided', async () => {
    const items = [{ thread: { id: 't1', subject: 'R', lastMessageAt: '' }, messages: [msg('1', 't1')] }] as never
    const v = await suggestFiling(items, async () => tri({ threadId: 't1' }), { account: { aieliaMayRead: true, excludedFolders: [], excludedSenders: [], address: 'me@x.com' }, folders, all: [], model: async () => { throw new Error('down') } }, 30)
    expect(v).toMatchObject({ failedCalls: 1, undecided: 1, groups: [] })
  })
})

describe('suggestFiling with an excluded folder', () => {
  const secret = folder('sec', 'Divorce lawyer', 'custom')
  const all = [...folders, secret]
  const items = [{ thread: { id: 't1', subject: 'Receipt', lastMessageAt: '2026-11-01T00:00:00.000Z' }, messages: [msg('1', 't1')] }] as never
  const account = { aieliaMayRead: true, excludedFolders: ['Divorce lawyer'], excludedSenders: [], address: 'me@x.com' }
  it('does not offer, name or accept the excluded folder', async () => {
    const seen: string[] = []
    const v = await suggestFiling(items, async () => tri({ threadId: 't1' }), {
      account, folders: all, all: [],
      model: async (_s, user) => { seen.push(user); return JSON.stringify({ filing: [{ threadId: 't1', folder: 'Divorce lawyer', reason: 'guess' }] }) },
    }, 30)
    expect(seen.join('\n')).not.toContain('Divorce')
    expect(JSON.stringify(v)).not.toContain('Divorce')
    expect(v.groups).toEqual([])
    expect(v.undecided).toBe(1)
  })
})

describe('folderHints', () => {
  it('does not call a folder empty when its mail is simply not loaded', async () => {
    const { folderHints } = await import('./filing-suggestions.js')
    const filed = { ...msg('9', 't9', 'a@shop.com'), folderIds: ['fin'] } as Message
    const h = folderHints(folders, [filed])
    expect(h).toContain('"Finance": 1 message(s) loaded, mostly from shop.com')
    expect(h).toContain('"Archive" (archive): contents not loaded')
    expect(h).not.toContain('Junk')
  })
})

describe('suggestFiling after a failed call', () => {
  const items = [{ thread: { id: 't1', subject: 'Receipt', lastMessageAt: '2026-11-01T00:00:00.000Z' }, messages: [msg('1', 't1')] }] as never
  const account = { aieliaMayRead: true, excludedFolders: [], excludedSenders: [], address: 'me@x.com' }

  it('asks once more, and places what the second answer names', async () => {
    let calls = 0
    const v = await suggestFiling(items, async () => tri({ threadId: 't1' }), { account, folders, all: [], model: async () => {
      if (++calls === 1) throw new Error('down')
      return JSON.stringify({ filing: [{ threadId: 't1', folder: 'Finance', reason: 'receipt' }] })
    } }, 30)
    expect(calls).toBe(2)
    expect(v).toMatchObject({ undecided: 0, failedCalls: 0 })
    expect(v.groups.map((g) => g.folder)).toEqual(['Finance'])
  })

  it('counts a thread that was never reviewed instead of leaving it out silently', async () => {
    const v = await suggestFiling(items, async () => undefined, { account, folders, all: [], model: async () => '' }, 30)
    expect(v).toMatchObject({ threads: 1, informative: 0, needAction: 0, notReviewed: 1 })
  })
})
