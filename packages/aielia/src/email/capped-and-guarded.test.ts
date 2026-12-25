// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import type { ChatMessage } from '@buildaharness/runtime'
import { FakeEmailProvider } from '../mail-testkit-contract.js'
import { InMemoryEmailCache } from '../mail-contract.js'
import { syncAccount } from '../mail-contract.js'
import { generateLabelledCorpus } from '../mail-testkit-contract.js'
import { OfflineEmailSession, sampleDraftModel, sampleJunkModel, sampleTriageModel } from './offline-session.js'
import { TRIAGE_SYSTEM_PROMPT } from './triage.js'
import { DRAFT_SYSTEM_PROMPT, findGaps } from './draft.js'
import { EmailSendError, SendCoordinator, createProviderSender, type StagedMessage } from './send.js'
import { EmailWorkbench, type ModelFn, type WorkbenchOptions } from './workbench.js'
import { folderHints } from './filing-suggestions.js'
import { classifyMailCall } from './mail-spend.js'
import { CHAT_CALL } from '../writer/write-spend.js'

const NOW = '2026-11-02T00:00:00.000Z'

async function bench(extra: Partial<WorkbenchOptions> = {}, answer?: ModelFn) {
  const corpus = generateLabelledCorpus()
  const provider = new FakeEmailProvider(corpus.mailbox)
  // The corpus files nothing, so some inbox mail is filed here first.
  await provider.move(corpus.mailbox.messages.filter((m) => m.folderIds.includes('fld-inbox')).slice(0, 6).map((m) => m.id), 'fld-projects')
  const cache = new InMemoryEmailCache()
  await syncAccount(provider, cache)
  const triage = sampleTriageModel(corpus.mailbox.categoryByThread)
  const junk = sampleJunkModel(corpus.mailbox.categoryByThread)
  const prompts: Array<{ system: string; user: string }> = []
  const model: ModelFn = async (system, user) => {
    prompts.push({ system, user })
    if (answer) return answer(system, user)
    if (system === TRIAGE_SYSTEM_PROMPT) return triage(system, user)
    if (system === DRAFT_SYSTEM_PROMPT) return JSON.stringify({ body: 'I will pay 500 on Monday.', statesDatePriceOrCommitment: true })
    if (system.startsWith('You decide whether email threads are junk')) return junk(system, user)
    return '{"answer":"ok"}'
  }
  const wb = new EmailWorkbench({ provider, cache, model, now: () => NOW, window: 'all', ...extra })
  await wb.refresh()
  const folders = await cache.getFolders(provider.account.id)
  const all = (await cache.queryMessages({}, { offset: 0, limit: 100_000 })).items
  return { wb, provider, cache, folders, all, prompts }
}

describe('a folder excluded by name never reaches the model', () => {
  it('spam: the reply review of flagged mail skips it', async () => {
    // Everything is called spam, so every thread goes to the reply review.
    const spamAll: ModelFn = async (system, user) => {
      const ids = [...user.matchAll(/^Thread ("(?:[^"\\]|\\.)*")/gm)].map((m) => JSON.parse(m[1]!) as string)
      if (system.startsWith('You decide whether email threads are junk')) return JSON.stringify({ junk: ids.map((threadId) => ({ threadId, verdict: 'likely_spam', reason: 'x' })) })
      return '{}'
    }
    const t = await bench({}, spamAll)
    const inbox = t.folders.find((f) => f.kind === 'inbox')!
    t.provider.account.excludedFolders = [inbox.name]
    await t.wb.spam(365)
    // Text that a readable message (another folder) also carries may legitimately appear: it is that message's text.
    const readable = t.all.filter((m) => !m.folderIds.includes(inbox.id)).map((m) => m.textBody)
    const subjects = t.all.filter((m) => m.folderIds.includes(inbox.id)).map((m) => m.textBody.slice(0, 40)).filter((s) => s.length > 20 && !readable.some((r) => r.includes(s)))
    expect(subjects.length).toBeGreaterThan(0)
    for (const p of t.prompts) for (const s of subjects) expect(p.user.includes(s), s).toBe(false)
  })

  it('rules: the review behind the gate skips it', async () => {
    const t = await bench()
    const custom = t.folders.filter((f) => f.kind === 'custom')
    expect(custom.length).toBeGreaterThan(0)
    expect(t.all.some((m) => custom.some((f) => m.folderIds.includes(f.id)))).toBe(true)
    t.provider.account.excludedFolders = custom.map((f) => f.name)
    await t.wb.ruleProposals()
    expect(t.prompts).toEqual([])
  })

  it('filing: the folder list holds neither the excluded folder nor the senders in it', async () => {
    const t = await bench()
    const custom = t.folders.find((f) => f.kind === 'custom' && t.all.some((m) => m.folderIds.includes(f.id)))!
    const account = { ...t.provider.account, excludedFolders: [custom.name] }
    expect(folderHints(t.folders, t.all, account)).not.toContain(custom.name)
    const domain = t.all.find((m) => m.folderIds.includes(custom.id))!.from.address.split('@')[1]!
    const only = { ...account, excludedFolders: [], excludedSenders: [`@${domain}`] }
    expect(folderHints(t.folders, t.all, only)).not.toContain(domain)
  })

  it('the offline session review skips it too', async () => {
    const users: string[] = []
    const s = new OfflineEmailSession({ now: () => NOW, triageModel: async (_s, u) => { users.push(u); return '{"triage":[]}' } })
    const folders = await s.provider.listFolders()
    s.provider.account.excludedFolders = folders.map((f) => f.name)
    await s.review()
    expect(users).toEqual([])
  })
})

describe('the draft facts check in the workbench', () => {
  const claims = (log: string[]) => ({
    async *callChat() { /* unused */ },
    callChatSync: async () => { throw new Error('unused') },
    callChatStructured: async (messages: ChatMessage[]) => {
      log.push(messages[0]!.content)
      return { content: messages[0]!.content.startsWith('You list the claims') ? '{"claims":[]}' : '{}' }
    },
  })

  it('runs by default for a draft that states a date or price', async () => {
    const log: string[] = []
    const t = await bench({ claimsClient: claims(log) })
    const r = await t.wb.draft(t.wb.inboxThreads()[0]!.thread.id)
    expect(r.ok).toBe(true)
    expect(log.length).toBeGreaterThan(0)
  })
  it('is skipped when the user switches it off, read each time', async () => {
    const log: string[] = []
    let on = false
    const t = await bench({ claimsClient: claims(log), factsCheck: () => on })
    const r = await t.wb.draft(t.wb.inboxThreads()[0]!.thread.id)
    expect(r.ok && r.draft.facts.state).toBe('skipped')
    expect(log).toEqual([])
    on = true
    await t.wb.draft(t.wb.inboxThreads()[0]!.thread.id)
    expect(log.length).toBeGreaterThan(0)
  })
  it('with no client for it, the draft says it was not checked', async () => {
    const t = await bench()
    const r = await t.wb.draft(t.wb.inboxThreads()[0]!.thread.id)
    expect(r.ok && r.draft.facts.state).toBe('not_checked')
  })
})

describe('a draft with unfilled gaps cannot be staged or sent', () => {
  const msg = (textBody: string, subject = 'Hi'): StagedMessage => ({ to: [{ address: 'a@example.org' }], cc: [], bcc: [], subject, textBody })
  const provider = () => new FakeEmailProvider(generateLabelledCorpus().mailbox)

  it('stage and restage refuse it', async () => {
    const c = new SendCoordinator(provider())
    await expect(c.stage(msg('Yes, on [[GAP: which day?]].'))).rejects.toMatchObject({ code: 'unfilled_gap' })
    await expect(c.stage(msg('Yes, on [[GAP: never closed'))).rejects.toMatchObject({ code: 'unfilled_gap' })
    await expect(c.stage(msg('Yes.', 'Re: [[GAP: topic]]'))).rejects.toMatchObject({ code: 'unfilled_gap' })
    const s = await c.stage(msg('Yes, on Monday.'))
    await expect(c.restage(s.id, msg('Yes, on [[GAP: which day?]].'))).rejects.toBeInstanceOf(EmailSendError)
  })
  it('the direct sender refuses it', async () => {
    const send = createProviderSender(provider())
    await expect(send({ to: 'a@example.org', subject: 'x', body: '[[GAP: x]]' })).rejects.toMatchObject({ code: 'unfilled_gap' })
  })
  it('the sample reply still stages, and a model that leaves a gap is not staged', async () => {
    expect(findGaps(JSON.parse(await sampleDraftModel('', '')).body)).toEqual([])
    const s = new OfflineEmailSession({ now: () => NOW, draftModel: async () => JSON.stringify({ body: 'By [[GAP: which day?]].' }) })
    await s.review()
    const r = await s.reply()
    expect(r.staged).toBeUndefined()
    expect(r.lines.join('\n')).toContain('which day?')
    expect(s.pending()).toEqual([])
  })
})

describe('every mail model prompt has its own spend type', () => {
  const dir = new URL('.', import.meta.url)
  const files = readdirSync(dir).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))

  it('each exported *_SYSTEM_PROMPT is classified, never as chat', async () => {
    let seen = 0
    for (const f of files) {
      const source = readFileSync(new URL(f, dir), 'utf8')
      for (const [, name] of source.matchAll(/export const (\w+_SYSTEM_PROMPT)\b/g)) {
        const mod = (await import(`./${f.replace(/\.ts$/, '.js')}`)) as Record<string, string>
        seen++
        expect(classifyMailCall([{ role: 'system', content: mod[name!]! }]).id, name).not.toBe(CHAT_CALL.id)
      }
    }
    expect(seen).toBeGreaterThanOrEqual(11)
  })

  it('no module writes a system prompt inline', () => {
    // A prompt written where it is used would escape the check above. They are all exported constants named *_SYSTEM_PROMPT.
    for (const f of files) expect(readFileSync(new URL(f, dir), 'utf8'), f).not.toMatch(/const system\s*=/)
  })

  it('what the workbench actually sends is classified', async () => {
    const t = await bench()
    await t.wb.spam(365)
    await t.wb.filing(365)
    await t.wb.senders(365)
    await t.wb.ask('what is new?')
    const ids = new Set(t.prompts.map((p) => classifyMailCall([{ role: 'system', content: p.system }]).id))
    expect(ids.has(CHAT_CALL.id)).toBe(false)
    for (const id of ['mail_sender', 'mail_filing', 'mail_ask']) expect(ids).toContain(id)
  })
})
