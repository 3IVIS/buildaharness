// @vitest-environment node
// Wave 8 (W8-B) pins: what the shared mail judgement shows a model and how it batches equals what Aielia's own code does. Aielia's functions are
// the oracle (they are the hand-written entry points); the shared parts must reproduce them exactly. Runtime tests live next to the parts; this
// one imports Aielia, which runtime may not.
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { judgeBatchFrom, memoryRecordStore, type JudgeSpec } from '@buildaharness/runtime'
import { assistantAppliedText, mailJudgeParts, mailSourceOf, mailThreadSource, type MailThreadItems } from '@buildaharness/runtime/mail'
import { InMemoryTriageStore, triageThreads } from '../../aielia/src/email/triage.js'
import { runCatchUp } from '../../aielia/src/email/catch-up.js'
import { buildMailModelInput } from '../../aielia/src/email/model-input.js'
import { FakeEmailProvider } from '../../aielia/src/email/fake-provider.js'
import type { Account, Folder, Message, Thread } from '../../aielia/src/email/model.js'

const account: Account = { id: 'a1', provider: 'fake', address: 'me@example.com', displayName: 'Me', aieliaMayRead: true, excludedFolders: [], excludedSenders: ['@blocked.example'] }
const folders: Folder[] = [{ id: 'inbox', accountId: 'a1', providerId: 'inbox', name: 'Inbox', kind: 'inbox', unreadCount: 0 }]
const msg = (id: string, thread: string, from: string, date: string, body: string, subject = `Subject ${id}`, name?: string): Message => ({
  id, accountId: 'a1', threadId: thread, providerId: id, folderIds: ['inbox'], from: { address: from, ...(name ? { name } : {}) }, to: [{ address: 'me@example.com' }, { address: 'bo@x.example' }],
  cc: [], subject, date, headers: {}, textBody: body, attachments: [], flags: { read: false, starred: false, draft: false },
})
const threadsOf = (messages: Message[]): Thread[] => [...new Set(messages.map((m) => m.threadId))].map((id) => {
  const ms = messages.filter((m) => m.threadId === id)
  return { id, accountId: 'a1', providerId: id, subject: ms[0]!.subject, messageIds: ms.map((m) => m.id), folderIds: ['inbox'], participants: [], lastMessageAt: ms.map((m) => m.date).sort().pop()!, unread: true }
})
const box = (messages: Message[]): FakeEmailProvider => new FakeEmailProvider({ account, folders, messages, threads: threadsOf(messages) })
const items = (messages: Message[]): MailThreadItems => {
  const mail = mailSourceOf(box(messages) as never)
  return { ...mailThreadSource(mail, { listWithheld: true }), mail }
}
const Entry = z.object({ threadId: z.string() })
const spec = (i: MailThreadItems): JudgeSpec<any, z.infer<typeof Entry>, { ok: true }> => ({
  ...mailJudgeParts(i), system: 'S', listKey: 'triage', entry: Entry, entryId: (e) => e.threadId, toRecord: () => ({ ok: true }),
})

describe('mailJudgeParts.render shows what Aielia shows (D2)', () => {
  const many = [
    msg('a1', 't1', 'ann@x.example', '2026-01-01T10:00:00Z', 'Hello there', 'First', 'Ann Lee'),
    msg('a2', 't1', 'me@example.com', '2026-01-02T10:00:00Z', 'Reply body', 'Re: First'),
    msg('b1', 't2', 'bob@x.example', '2026-01-03T10:00:00Z', 'x'.repeat(2500)),
    msg('c1', 't3', 'cy@blocked.example', '2026-01-04T10:00:00Z', 'SECRET'),
    ...Array.from({ length: 7 }, (_, i) => msg(`d${i}`, 't4', 'dee@x.example', `2026-02-0${i + 1}T10:00:00Z`, `body ${i}`)),
  ]
  it('is byte for byte the request Aielia sends, and withholds what it withholds', async () => {
    const asked: string[] = []
    const store = new InMemoryTriageStore()
    const p = box(many)
    const threads = (await p.listThreads('inbox')).items
    const loaded = await Promise.all(threads.map(async (t) => ({ thread: t, messages: (await p.getThread(t.id)).messages })))
    // triage says today's date, so the shared parts do too, from the same clock
    const now = (): string => '2026-03-01T00:00:00Z'
    await triageThreads(loaded, { account, folders, model: async (_s, u) => (asked.push(u), '{}'), store, now })
    const i = items(many)
    const shared: string[] = []
    await judgeBatchFrom(i, { ...spec(i), ...mailJudgeParts(i, { today: true, now }) }, { store: memoryRecordStore(), ask: async (_s, u) => (shared.push(u), '{}') })
    expect(shared).toEqual(asked)
    expect(shared[0]).toMatch(/^Today is Sunday 2026-03-01 \(UTC\)\./)
    expect(shared[0]).not.toContain('SECRET')
    expect(shared[0]).toContain('To: me@example.com, bo@x.example')
    expect(shared[0]).toContain('From: Ann Lee <ann@x.example>')
    expect(shared[0]).toContain('Subject: Re: First')
    expect(shared[0]).toContain('(5 message(s), oldest first)')
  })

  it('each message is what buildMailModelInput makes of it (its own wrapper)', async () => {
    const i = items(many)
    const t = (await i.mail.listThreads('inbox')).items.find((x) => x.id === 't1')!
    const r = await mailJudgeParts(i).render(t)
    const folderList = await i.mail.listFolders()
    const parts = many.filter((m) => m.threadId === 't1').map((m) => (buildMailModelInput(account, m, folderList) as { text: string }).text)
    expect(r).toEqual({ text: `Thread "t1" (2 message(s), oldest first):\n${parts.join('\n---\n')}` })
  })
})

describe('catch-up chunking (D11)', () => {
  it('chunkBeforeRender asks 16 then 4 as runCatchUp does when four of the first twenty are withheld', async () => {
    const messages = Array.from({ length: 24 }, (_, i) => msg(`m${String(i).padStart(2, '0')}`, `t${String(i).padStart(2, '0')}`, i >= 10 && i < 14 ? 'x@blocked.example' : 'a@x.example', `2026-03-${String(i + 1).padStart(2, '0')}T10:00:00Z`, `b${i}`))
    const p = box(messages)
    const hw: string[][] = []
    const ids = (u: string): string[] => [...u.matchAll(/^Thread "([^"]+)"/gm)].map((m) => m[1]!)
    const cache: any = {
      getFolders: async () => folders,
      listThreads: async (_f: unknown, o: { offset: number; limit: number }) => {
        const all = (await p.listThreads('inbox')).items
        return { items: all.slice(o.offset, o.offset + o.limit), total: all.length }
      },
      queryMessages: async (q: { threadId: string }, o: { offset: number; limit: number }) => {
        const m = (await p.getThread(q.threadId)).messages
        return { items: m.slice(o.offset, o.offset + o.limit), total: m.length }
      },
    }
    await runCatchUp({ account, cache, store: new InMemoryTriageStore(), model: async (_s: string, u: string) => (hw.push(ids(u)), '{}') } as never)
    const i = items(messages)
    const shared: string[][] = []
    await judgeBatchFrom(i, spec(i), { store: memoryRecordStore(), chunkBeforeRender: true, ask: async (_s, u) => (shared.push(ids(u)), '{}') })
    expect(shared).toEqual(hw)
    expect(shared.map((c) => c.length)).toEqual([16, 4])
  })
})

describe('applied-result wording (D12)', () => {
  it('is the words of Aielia\'s organise tools', () => {
    expect(assistantAppliedText({ change: { type: 'move', folderId: 'fld-junk' }, count: 6, actionId: 'act-1' })).toBe('mail_move changed 6 message(s) (action act-1). The user can undo it.')
    expect(assistantAppliedText({ change: { type: 'label', folderId: 'x', add: true }, count: 1, actionId: 'act-2' })).toBe('mail_label changed 1 message(s) (action act-2). The user can undo it.')
    expect(assistantAppliedText({ change: { type: 'read', read: true }, count: 2, actionId: 'a' })).toBe('mail_mark_read changed 2 message(s) (action a). The user can undo it.')
    expect(assistantAppliedText({ change: { type: 'flag', starred: true }, count: 2, actionId: 'a' })).toBe('mail_flag changed 2 message(s) (action a). The user can undo it.')
  })
})
