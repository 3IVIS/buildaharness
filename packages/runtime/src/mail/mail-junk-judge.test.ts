import { describe, expect, it } from 'vitest'
import { memoryRecordStore } from '../parts/judge-batch'
import { classifyMailJunk } from './mail-junk-judge'
import { classifyJunk, InMemoryJunkStore, JUNK_SYSTEM_PROMPT, learnJunkSignals, type JunkVerdict } from './mail-junk'
import { mailJudgeParts, type MailThreadItems } from './mail-judge'
import { mailSourceOf, mailThreadSource } from './mail-source'
import { createMemoryMailbox } from './memory-mail'
import type { Account, Folder, Message } from './model'

const account: Account = { id: 'a1', provider: 'fake', address: 'me@example.com', displayName: 'Me', aieliaMayRead: true, excludedFolders: [], excludedSenders: ['@blocked.example'] }
const folders: Folder[] = ['inbox', 'junk', 'sent'].map((k) => ({ id: k, accountId: 'a1', providerId: k, name: k, kind: k as Folder['kind'], unreadCount: 0 }))
let n = 0
const msg = (thread: string, from: string, folder: string, extra: Partial<Message> = {}): Message => ({
  id: `m${++n}`, accountId: 'a1', threadId: thread, providerId: `m${n}`, folderIds: [folder], from: { address: from }, to: [{ address: 'me@example.com' }], cc: [], subject: `Subject ${thread}`,
  date: `2026-01-0${(n % 8) + 1}T00:00:00Z`, headers: {}, textBody: `body ${'x'.repeat(30)} ${thread}`, attachments: [], flags: { read: false, starred: false, draft: false }, ...extra,
})
const data = (): Message[] => {
  n = 0
  return [
    msg('t-j1', 'bad@spam.example', 'junk'), msg('t-j2', 'bad@spam.example', 'junk'), msg('t-exact', 'bad@spam.example', 'inbox'),
    msg('t-corr', 'friend@x.example', 'inbox'), msg('t-sent', 'me@example.com', 'sent', { to: [{ address: 'friend@x.example' }] }),
    msg('t-model', 'new@promo.example', 'inbox'), msg('t-model2', 'another@promo.example', 'inbox'), msg('t-blocked', 'x@blocked.example', 'inbox'),
  ]
}
const open = (): MailThreadItems => {
  const mail = mailSourceOf(createMemoryMailbox({ account, folders, messages: data() }))
  return { ...mailThreadSource(mail), mail }
}
const reply = (user: string): string => JSON.stringify({ junk: [...user.matchAll(/Thread "([^"]+)"/g)].map((m) => ({ threadId: m[1], verdict: 'likely_spam', reason: `r ${m[1]}` })) })

describe('classifyMailJunk', () => {
  it('gives what classifyJunk gives for the same threads, signals and guards, and reads nothing the gate withholds', async () => {
    const items = open()
    const asked: string[] = []
    const store = memoryRecordStore<JunkVerdict>()
    const triage = memoryRecordStore<{ needsReply: boolean }>()
    await triage.put('t-exact', { needsReply: false })
    await triage.put('t-model2', { needsReply: true })
    const r = await classifyMailJunk(items, { ask: async (_s, u) => (asked.push(u), reply(u)), store, replyGuard: triage, now: () => '2026-02-01T00:00:00.000Z' })
    // the same inputs through classifyJunk
    const mail = items.mail
    const all = (await Promise.all(folders.map((f) => mail.listMessages(f.id)))).flatMap((p) => p.items)
    const threads = await Promise.all((await items.list()).items.map((t) => mail.getThread(t.id)))
    const direct = new InMemoryJunkStore()
    const directAsked: string[] = []
    await classifyJunk(threads.map((t) => ({ thread: t.thread, messages: t.messages })), {
      account, folders, signals: learnJunkSignals(all, folders, [account.address], undefined, { account }), model: async (_s, u) => (directAsked.push(u), reply(u)), store: direct,
      triage: { get: async (id) => { const x = await triage.get(id); return x ? ({ threadId: id, needsReply: x.record.needsReply } as never) : undefined }, put: async () => undefined }, skipJudged: true, now: () => '2026-02-01T00:00:00.000Z',
    })
    expect(asked).toEqual(directAsked)
    for (const v of direct.all()) expect((await store.get(v.threadId))?.record, v.threadId).toEqual(v)
    expect(r.written.map((w) => w.id).sort()).toEqual(direct.all().map((v) => v.threadId).sort())
    const rec = async (id: string) => (await store.get(id))?.record
    expect(await rec('t-exact')).toMatchObject({ verdict: 'likely_spam', basis: 'exact' })
    expect(await rec('t-corr')).toMatchObject({ verdict: 'not_spam', basis: 'correspondent' })
    expect(await rec('t-model2')).toMatchObject({ verdict: 'unsure', basis: 'guard' })
    expect(await rec('t-model')).toMatchObject({ verdict: 'unsure', basis: 'guard' }) // no review record: never spam
    expect(await rec('t-blocked')).toBeUndefined()
    expect(asked.join('')).not.toContain('t-blocked')
    expect(r.settled).toContain('t-exact')
  })

  it('keeps a person\'s decision, leaves a judged thread alone and judges again on request', async () => {
    const items = open()
    const store = memoryRecordStore<JunkVerdict>()
    let calls = 0
    const ask = async (_s: string, u: string) => (calls++, reply(u))
    await store.put('t-model', { threadId: 't-model', verdict: 'not_spam', basis: 'correspondent', reason: 'Set by the user.', userOverridden: true, judgedAt: '2026-01-01T00:00:00Z' })
    const first = await classifyMailJunk(items, { ask, store })
    expect(first.skipped).toContainEqual({ id: 't-model', reason: 'pinned' })
    expect((await store.get('t-model'))?.record.verdict).toBe('not_spam')
    const before = calls
    const second = await classifyMailJunk(items, { ask, store, now: () => '2099-01-01T00:00:00.000Z' })
    expect(calls).toBe(before + 0)
    expect(second.alreadyDone.length).toBeGreaterThan(0)
    const third = await classifyMailJunk(items, { ask, store, again: true })
    expect(calls).toBeGreaterThan(before)
    expect(third.alreadyDone).toEqual([])
    expect((await store.get('t-model'))?.record.userOverridden).toBe(true)
  })

  it('a sender with a kind is decided from it without a model call; the instructions are the design\'s', async () => {
    const items = open()
    const store = memoryRecordStore<JunkVerdict>()
    const profiles = memoryRecordStore<{ kind: 'person' | 'suspicious'; reason: string }>()
    await profiles.put('new@promo.example', { kind: 'person', reason: 'writes to you' })
    const systems: string[] = []
    await classifyMailJunk(items, { ask: async (s, u) => (systems.push(s), reply(u)), store, profiles, system: `${JUNK_SYSTEM_PROMPT} Extra.` })
    expect((await store.get('t-model'))?.record).toMatchObject({ verdict: 'not_spam', basis: 'profile' })
    expect(systems.length).toBeGreaterThan(0)
    expect(systems.every((s) => s.endsWith('Extra.'))).toBe(true)
  })

  it('a switched-off account gives no read and no call', async () => {
    const mail = mailSourceOf(createMemoryMailbox({ account: { ...account, aieliaMayRead: false }, folders, messages: data() }))
    let calls = 0
    const r = await classifyMailJunk({ ...mailThreadSource(mail), mail }, { ask: async () => (calls++, ''), store: memoryRecordStore() })
    expect(calls).toBe(0)
    expect(r.written).toEqual([])
  })
})

describe('mailJudgeParts header option', () => {
  it('plain header with 3 messages of 1200 characters is the layout of the junk request', async () => {
    n = 0
    const msgs = [1, 2, 3, 4].map((i) => msg('t-long', 'a@x.example', 'inbox', { date: `2026-01-0${i}T00:00:00Z`, textBody: 'y'.repeat(2000) }))
    const mail = mailSourceOf(createMemoryMailbox({ account, folders, messages: msgs }))
    const items = { ...mailThreadSource(mail), mail }
    const thread = (await items.list()).items[0]!
    const plain = await mailJudgeParts(items, { header: 'plain', maxMessages: 3, maxBodyChars: 1200 }).render(thread)
    const counted = await mailJudgeParts(items, { maxMessages: 3, maxBodyChars: 1200 }).render(thread)
    if (!('text' in plain) || !('text' in counted)) throw new Error('skipped')
    expect(plain.text.startsWith('Thread "t-long":\n')).toBe(true)
    expect(counted.text.startsWith('Thread "t-long" (3 message(s), oldest first):\n')).toBe(true)
    expect(plain.text.split('\n---\n')).toHaveLength(3)
    expect(plain.text.split('\n').slice(1).join('\n')).toBe(counted.text.split('\n').slice(1).join('\n'))
    expect(plain.text).not.toContain('y'.repeat(1201))
  })
})
