import { describe, expect, it, vi } from 'vitest'
import { FakeEmailProvider, FixtureLocalSource, FIXTURE_LOCAL_ACCOUNT, generateSyntheticMailbox } from './testkit/index'
import { assembleMailboxWith, createLocalMailboxWith, createRemoteMailboxWith, type AssembleMailboxOptions, type MailboxAssemblyPorts } from './mail-mailbox'
import { InMemoryEmailCache } from './mail-cache'
import { syncForWindow } from './mail-review-window'
import { createMemorySettingsStore } from '../parts/settings-store'

type Llm = { name: string }
const WB = { refresh: vi.fn(async () => undefined) }
const ports = (): MailboxAssemblyPorts<Llm, unknown, typeof WB, { kind: 'app'; wb: boolean }> & { made: unknown[] } => {
  const made: unknown[] = []
  return {
    made,
    modelOf: (llm) => async () => llm.name,
    createWorkbench: (a) => { made.push(a); return WB },
    createApp: (a) => ({ kind: 'app', wb: a.workbench !== undefined }),
    askApp: async (_app, q) => ({ reply: `answer to ${q}`, cited: [{ threadId: 't1', subject: 'S1' }, { threadId: 't2', subject: 'S2' }] }),
    notConnectedReply: 'not connected',
  }
}
const options = (over: Partial<AssembleMailboxOptions<Llm>> = {}): AssembleMailboxOptions<Llm> => ({ windowDays: 365, label: 'L', serverSearch: true, now: new Date('2026-12-01T00:00:00Z'), ...over })

async function synced(suffix = '') {
  const provider = new FakeEmailProvider()
  const cache = new InMemoryEmailCache()
  await syncForWindow(provider, cache, createMemorySettingsStore(), 365, { now: new Date('2026-12-01T00:00:00Z') })
  return { provider, cache, suffix }
}

describe('assembleMailboxWith', () => {
  it('lists the folders with the part suffix, the inbox newest first, and loads one folder', async () => {
    const part = await synced(' (1)')
    const box = await assembleMailboxWith([part], options(), ports())
    expect(box.folders.every((f) => f.name.endsWith(' (1)'))).toBe(true)
    expect(box.inbox.length).toBeGreaterThan(0)
    expect([...box.inbox].map((m) => m.date)).toEqual([...box.inbox].map((m) => m.date).sort((a, b) => b.localeCompare(a)))
    const inbox = box.folders.find((f) => f.kind === 'inbox')!
    expect((await box.loadFolder(inbox.id)).length).toBe(box.inbox.length)
    expect(await box.loadFolder('missing')).toEqual([])
    expect(box.live).toEqual({ label: 'L', serverSearch: true })
    expect(box.windowDays).toBe(365)
  })

  it('without a model: read only, the chat says it is not connected and no workbench is made', async () => {
    const p = ports()
    const box = await assembleMailboxWith([await synced()], options(), p)
    expect(p.made).toEqual([])
    expect(box.app).toEqual({ kind: 'app', wb: false })
    expect(await box.ask('hi')).toEqual({ reply: 'not connected', model: 'local' })
    expect('canMove' in box).toBe(false)
  })

  it('with a model: the workbench is made over the first part, refreshed, and the chat cites subjects', async () => {
    const p = ports()
    const canMove = () => true
    const box = await assembleMailboxWith([await synced()], options({ llm: { name: 'm' }, windowDays: 'all', canMove, factsCheck: () => true }), p)
    expect(WB.refresh).toHaveBeenCalled()
    const made = p.made[0] as { window: unknown; now?: () => string; onEvent?: unknown; factsCheck?: unknown }
    expect(made.window).toBe('all')
    expect(made.now?.()).toBe('2026-12-01T00:00:00.000Z')
    expect('onEvent' in made).toBe(false)
    expect(typeof made.factsCheck).toBe('function')
    expect(box.app).toEqual({ kind: 'app', wb: true })
    expect('windowDays' in box).toBe(false)
    expect(box.canMove).toBe(canMove)
    expect(await box.ask('q')).toEqual({ reply: 'answer to q', model: 'app', cited: [{ threadId: 't1', subject: 'S1' }, { threadId: 't2', subject: 'S2' }] })
  })
})

describe('createRemoteMailboxWith', () => {
  it('uses no model when the account\'s read switch is off, and a server search otherwise', async () => {
    const provider = new FakeEmailProvider()
    provider.account.aieliaMayRead = false
    const seen: AssembleMailboxOptions<Llm>[] = []
    await createRemoteMailboxWith({ provider, label: 'x', llm: { name: 'm' }, windowDays: 365, now: new Date('2026-12-01T00:00:00Z') }, async (parts, o) => { seen.push(o); return parts.length })
    expect(seen[0]).toMatchObject({ label: 'x', serverSearch: true, windowDays: 365 })
    expect('llm' in seen[0]!).toBe(false)
    provider.account.aieliaMayRead = true
    await createRemoteMailboxWith({ provider, label: 'x', llm: { name: 'm' } }, async (_parts, o) => { seen.push(o); return 0 })
    expect(seen[1]!.llm).toEqual({ name: 'm' })
    expect(seen[1]!.windowDays).toBe(30)
  })
})

describe('createLocalMailboxWith', () => {
  const run = async (over: Record<string, unknown>) => {
    const source = new FixtureLocalSource(generateSyntheticMailbox())
    const seen: { parts: number; o: AssembleMailboxOptions<Llm>; address: string; mayRead: boolean }[] = []
    await createLocalMailboxWith({ source, accountIds: [FIXTURE_LOCAL_ACCOUNT], windowDays: 365, now: new Date('2026-12-01T00:00:00Z'), ...over } as never, {
      modelOf: (llm: Llm) => async () => llm.name,
      assemble: async (parts, o) => { seen.push({ parts: parts.length, o: o as AssembleMailboxOptions<Llm>, address: parts[0]!.provider.account.address, mayRead: parts[0]!.provider.account.aieliaMayRead }); return 0 },
    })
    return seen[0]!
  }

  it('reads mail on this computer without a model: read only, no server to search, no moves', async () => {
    const r = await run({})
    expect(r.parts).toBe(1)
    expect(r.o).toMatchObject({ label: 'Apple Mail on this computer.', serverSearch: false, windowDays: 365 })
    expect('llm' in r.o).toBe(false)
    expect('canMove' in r.o).toBe(false)
    expect(r.mayRead).toBe(false)
    expect(r.address).toBe('this-computer@local')
  })

  it('a model reads only an account switched on; off or untouched keeps it out; actions allow moves', async () => {
    const on = await run({ llm: { name: '{"folders": []}' }, actions: {}, privacy: { aieliaMayRead: true, excludedFolders: [], excludedSenders: [] } })
    expect(on.mayRead).toBe(true)
    expect(on.o.llm).toEqual({ name: '{"folders": []}' })
    expect(on.o.canMove?.()).toBe(true)
    const off = await run({ llm: { name: 'x' }, privacy: { aieliaMayRead: false, excludedFolders: [], excludedSenders: [] } })
    expect('llm' in off.o).toBe(false)
    expect(off.mayRead).toBe(false)
    const untouched = await run({ llm: { name: 'x' } })
    expect('llm' in untouched.o).toBe(false)
  })
})
