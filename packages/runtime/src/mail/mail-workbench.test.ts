import { describe, expect, it } from 'vitest'
import { FakeEmailProvider, generateLabelledCorpus, OfflineMailSession, sampleJunkModel, sampleTriageModel } from './testkit/index'
import { InMemoryEmailCache } from './mail-cache'
import { syncAccount } from './mail-sync'
import { TRIAGE_SYSTEM_PROMPT } from './mail-triage'
import { JUNK_SYSTEM_PROMPT } from './mail-junk'
import { MailWorkbench, MAIL_ASK_SYSTEM_PROMPT, type ModelFn, type WorkbenchEvent, type WorkbenchPorts, type WorkbenchDraftInput } from './mail-workbench'
import { smartFolders, folderGroups, reasonFor, dropCorrection } from './mail-todo-view'
import type { MailToolDefinition } from './mail-organise-tools'
import { SendCoordinator } from './mail-send'

const TOOLS: MailToolDefinition[] = [{ name: 'mail_count', description: 'Count.', input_schema: { type: 'object', properties: {} } }]

async function setup(chat?: ModelFn, drafted: WorkbenchDraftInput[] = []) {
  const corpus = generateLabelledCorpus()
  const provider = new FakeEmailProvider(corpus.mailbox)
  const writes: string[] = []
  for (const k of ['move', 'label', 'flag', 'markRead', 'createDraft', 'send', 'delete'] as const) {
    const orig = (provider[k] as (...a: unknown[]) => Promise<unknown>).bind(provider)
    ;(provider as unknown as Record<string, unknown>)[k] = async (...a: unknown[]) => { writes.push(k); return orig(...a) }
  }
  const cache = new InMemoryEmailCache()
  await syncAccount(provider, cache)
  const triage = sampleTriageModel(corpus.mailbox.categoryByThread), junk = sampleJunkModel(corpus.mailbox.categoryByThread)
  const events: WorkbenchEvent[] = []
  const model: ModelFn = async (system, user) => (system === TRIAGE_SYSTEM_PROMPT ? triage(system, user) : system === JUNK_SYSTEM_PROMPT ? junk(system, user) : (chat ?? (async () => '{"answer":"ok"}'))(system, user))
  const ran: string[] = []
  const ports: WorkbenchPorts<{ body: string }> = {
    readTools: { definitions: TOOLS, isTool: (n) => n === 'mail_count', run: async (n) => { ran.push(n); return { ok: true, text: '3 messages', citations: [{ threadId: 't1', subject: 'Hello' }] } } },
    draft: async (input) => { drafted.push(input); return { ok: true, draft: { body: 'hi' } } },
  }
  const wb = new MailWorkbench({ provider, cache, model, now: () => '2026-11-02T00:00:00.000Z', onEvent: (e) => events.push(e), window: 'all', ports })
  await wb.refresh()
  return { wb, events, writes, ran, drafted, corpus, cache, provider }
}

describe('parts.mail_workbench', () => {
  it('reviews and builds a to-do list, with every model call reported, and writes nothing', async () => {
    const { wb, events, writes } = await setup()
    const v = await wb.catchUp('all')
    expect(v.needsResponse.length).toBeGreaterThan(0)
    expect(events.some((e) => e.kind === 'model_end')).toBe(true)
    const todo = await wb.todo()
    expect(todo.length).toBeGreaterThan(0)
    expect(writes).toEqual([])
  })
  it('ask goes through the tool port: its definitions are in the prompt, its result is cited', async () => {
    let n = 0
    const systems: string[] = []
    const { wb, ran } = await setup(async (system) => { systems.push(system); return ++n === 1 ? '{"tool":"mail_count","args":{}}' : '{"answer":"Three."}' })
    const a = await wb.ask('How many?')
    expect(a.reply).toBe('Three.')
    expect(ran).toEqual(['mail_count'])
    expect(a.cited).toEqual([{ threadId: 't1', subject: 'Hello' }])
    expect(systems[0]!.startsWith(MAIL_ASK_SYSTEM_PROMPT)).toBe(true)
    expect(systems[0]).toContain('- mail_count: Count.')
  })
  it('ask is told which message is open and what was said before, and starts no model call once stopped', async () => {
    const users: string[] = []
    const { wb } = await setup(async (_s, user) => { users.push(user); return '{"answer":"ok"}' })
    await wb.ask('and the one before?', { open: { messageId: 'm1', threadId: 'thr-7' }, history: [{ from: 'you', text: 'what did Priya send?' }, { from: 'aielia', text: 'An invoice.' }] })
    expect(users[0]).toContain('thr-7')
    expect(users[0]).toContain('User: what did Priya send?')
    expect(users[0]).toContain('You: An invoice.')
    const release = wb.stopWhen(() => true)
    await expect(wb.ask('x')).rejects.toThrow('Stopped.')
    release()
    expect(users).toHaveLength(1)
  })
  it('ask refuses a tool the port does not know and stops after the step limit', async () => {
    const { wb, ran } = await setup(async () => '{"tool":"mail_move","args":{}}')
    expect((await wb.ask('x')).reply).toMatch(/could not settle/)
    expect(ran).toEqual([])
  })
  it('draft hands the thread to the drafter port, with the check setting; an unknown thread is refused', async () => {
    const drafted: WorkbenchDraftInput[] = []
    const { wb, corpus } = await setup(undefined, drafted)
    expect(await wb.draft('nope')).toEqual({ ok: false, reason: 'That thread is not in the loaded mail.' })
    const id = Object.keys(corpus.mailbox.categoryByThread)[0]!
    const r = await wb.draft(id, 'Say yes.')
    expect(r).toEqual({ ok: true, draft: { body: 'hi' } })
    expect(drafted[0]!.told).toBe('Say yes.')
    expect(drafted[0]!.factsCheck).toBe('auto')
    expect(drafted[0]!.thread.length).toBeGreaterThan(0)
  })
  it('a failing model is reported and rethrown', async () => {
    const { wb, events } = await setup(async () => { throw new Error('down') })
    await expect(wb.ask('x')).rejects.toThrow('down')
    expect(events.some((e) => e.kind === 'model_error')).toBe(true)
  })
  it('an empty window says so', async () => {
    const { wb } = await setup()
    const late = new MailWorkbench({ ...(wb as unknown as { o: ConstructorParameters<typeof MailWorkbench>[0] }).o, now: () => '2030-01-01T00:00:00.000Z' })
    await late.refresh()
    expect((await late.spam(7)).note).toMatch(/nothing to check/)
  })
  it('rule proposals come through the gate and nothing is applied', async () => {
    const { wb, writes } = await setup()
    const r = await wb.ruleProposals()
    expect(r.proposals.every((p) => p.heldByGate <= p.inboxHits)).toBe(true)
    expect(writes).toEqual([])
  })
})

describe('parts.mail_todo_view', () => {
  it('smart folders count open items; a drag onto the same group records nothing', async () => {
    const { wb } = await setup()
    await wb.catchUp('all')
    const items = await wb.todo()
    const folders = smartFolders(items)
    expect(folders.map((f) => f.id)).toEqual(['smart:todo', 'smart:needs-reply', 'smart:waiting'])
    expect(folders[0]!.count).toBe(items.filter((i) => i.status === 'open').length)
    expect(folderGroups(items, 'smart:todo').length).toBe(4)
    const it0 = items.find((i) => i.threadId)!
    expect(reasonFor(items, it0.threadId!)?.group).toBe(it0.group)
    expect(dropCorrection([], it0, it0.group, '2026-11-02T00:00:00.000Z')).toEqual([])
  })
})

describe('parts.mail_offline_session', () => {
  it('runs review, to-do and a reply through the ports, and stages nothing it is not asked to', async () => {
    const s = new OfflineMailSession<{ threadId: string; to: never[]; subject: string; body: string; gaps: never[]; flags: never[]; facts: { state: 'skipped' }; meta: null }>({
      draft: async (i: WorkbenchDraftInput) => ({ ok: true, draft: { threadId: i.thread[0]!.threadId, to: [], subject: 's', body: 'Thanks.', gaps: [], flags: [], facts: { state: 'skipped' }, meta: null } }),
      runReadTool: async () => { throw new Error('not used') },
      runOrganise: (async () => { throw new Error('not used') }) as never,
      createSender: (provider: never) => new SendCoordinator(provider),
    } as never)
    const r = await s.review()
    expect(r.written).toBeGreaterThan(0)
    expect((await s.todo()).items.length).toBeGreaterThan(0)
  })
})
