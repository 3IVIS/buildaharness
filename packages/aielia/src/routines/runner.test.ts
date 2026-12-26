import { afterEach, describe, expect, it } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { InMemoryAdapter, type ILLMClient, type LockFiles } from '@buildaharness/runtime'
import { nodeFsBackend, nodeProcessAlive } from '@buildaharness/app-node'
import { createMemoryMailbox } from '@buildaharness/runtime/mail'
import { createRoutine, type Routine } from './model.js'
import { createFileRoutineStore, createRoutineStore } from './store.js'
import { createRoutineRunner, type RoutineRunnerPorts } from './runner.js'
import { EMAIL_ME_BODY, EMAIL_ME_SUBJECT } from './email-me.js'

let dir: string | undefined
afterEach(async () => { if (dir) await rm(dir, { recursive: true, force: true }); dir = undefined })

const HOUR = 3_600_000
const START = Date.parse('2026-03-02T00:00:00Z')

const hourly = (steps: Routine['steps']): Routine => ({ ...createRoutine({ id: 'r1', name: 'Hourly' }), schedule: { rule: { kind: 'hours', every: 1 }, missed: 'run_once' }, steps })
const note = hourly([{ id: 'tell', order: 0, title: 'Tell', type: 'notify', message: 'water the plants', inputs: [] }])

async function files() {
  dir = await mkdtemp(join(tmpdir(), 'runner-'))
  return nodeFsBackend({ privateRoots: [dir] }) as LockFiles
}

describe('routine runner', () => {
  it('records what a run cost and stops it at its spend cap', async () => {
    const store = createRoutineStore({ routines: new InMemoryAdapter(), runs: new InMemoryAdapter() })
    const two = (perRunUsd: number): Routine => ({
      ...hourly([
        { id: 'a', order: 0, title: 'A', type: 'ask_model', task: 'summarise', instructions: 'Say.', inputs: [] },
        { id: 'b', order: 1, title: 'B', type: 'ask_model', task: 'summarise', instructions: 'Say again.', inputs: ['a'] },
      ]),
      limits: { perRunUsd, perDayUsd: 5, runMinutes: 5 },
    })
    const client = {
      callChatStructured: async (_m: unknown, _t: unknown, o?: { onUsage?: (u: unknown) => void }) => {
        o?.onUsage?.({ inputTokens: 200, outputTokens: 100 })
        return { content: '{"summary":"ok"}' }
      },
    } as unknown as ILLMClient
    const runner = createRoutineRunner({ store, flows: new InMemoryAdapter(), state: new InMemoryAdapter(), steps: {}, model: { client, pricing: { backend: 'proxy', model: '' } } })
    await store.update('r1', () => two(1))
    const fine = await runner.runNow('r1', 'person')
    expect(fine.ok && fine.run.state).toBe('done')
    expect(fine.ok && fine.run.costUsd).toBeGreaterThan(0.001)
    await store.update('r1', () => two(0.001))
    const stopped = await runner.runNow('r1', 'person')
    expect(stopped.ok && stopped.run.state).not.toBe('done')
    expect(stopped.ok && stopped.run.reason).toMatch(/spending cap/)
  })

  it('runs a due routine once when two runners share the files', async () => {
    const backend = await files()
    let time = START
    const told: string[] = []
    const shared = { flows: new InMemoryAdapter(), state: new InMemoryAdapter() }
    const runner = () => {
      const { store, lock } = createFileRoutineStore({ files: backend, dir: dir!, owner: { pid: process.pid }, isAlive: nodeProcessAlive, now: () => time })
      const made = createRoutineRunner({ ...shared, store, lock, now: () => time, steps: { notify: async (n) => void told.push(n.message) } })
      return { made, store }
    }
    const a = runner()
    const b = runner()
    await a.store.update('r1', () => note)
    await a.made.setOn('r1', true)
    time += HOUR
    const results = await Promise.all([a.made.tick(), b.made.tick()])
    expect(results.filter((r) => r.active)).toHaveLength(1)
    await b.made.tick()
    expect(told).toEqual(['water the plants'])
    expect((await b.store.runsOf('r1')).map((r) => r.state)).toEqual(['done'])
  })

  const page = hourly([
    { id: 'page', order: 0, title: 'Page', type: 'fetch_page', url: 'https://seeds.example/list' },
    { id: 'new', order: 1, title: 'Changed', type: 'changed_since_last', input: 'page' },
    { id: 'draft', order: 2, title: 'Draft', type: 'write_email', instructions: 'Say what changed.', inputs: ['page'], onlyIf: 'new' },
    { id: 'send', order: 3, title: 'Send', type: 'send_email', draft: 'draft', to: ['sam@example.org'], onlyIf: 'new' },
  ])

  async function mailing(o: { routine?: Routine; badDrafts?: number; ownAddress?: string } = {}) {
    let bad = o.badDrafts ?? 0
    let time = START
    let text = 'beans'
    const box = createMemoryMailbox({
      account: { id: 'a', provider: 'imap', address: 'me@example.org', displayName: 'Me', aieliaMayRead: false, excludedFolders: [], excludedSenders: [] },
      folders: [{ id: 'out', accountId: 'a', providerId: 'Sent', name: 'Sent', kind: 'sent' }, { id: 'dr', accountId: 'a', providerId: 'Drafts', name: 'Drafts', kind: 'drafts' }] as never,
      messages: [],
    })
    const client = { callChatStructured: async (_m: unknown, _t: unknown, options?: { onUsage?: (u: unknown) => void }) => {
      options?.onUsage?.({ inputTokens: 1000, outputTokens: 100, costUsd: 0.15 })
      return { content: bad-- > 0 ? 'no idea' : JSON.stringify({ subject: 'Seeds', body: 'New seeds.' }) }
    } } as unknown as ILLMClient
    const store = createRoutineStore({ routines: new InMemoryAdapter(), runs: new InMemoryAdapter() }, { now: () => time })
    const state = new InMemoryAdapter()
    const steps: RoutineRunnerPorts['steps'] = {
      web: { resolve: async () => ['93.184.216.34'], fetch: (async () => new Response(text, { headers: { 'content-type': 'text/plain' } })) as typeof fetch },
      mailSend: { provider: box },
    }
    const runner = createRoutineRunner({ store, state, ...(o.ownAddress && { ownAddress: o.ownAddress }), flows: new InMemoryAdapter(), now: () => time, steps, model: { client, pricing: { backend: 'proxy', model: 'm' } } })
    await store.update('r1', () => o.routine ?? page)
    await runner.setOn('r1', true)
    const hour = async (change?: string) => { time += HOUR; if (change) text = change; return runner.tick() }
    return { box, store, runner, hour, state }
  }

  it('sends a corrected draft only after a yes to the corrected text', async () => {
    const { box, store, runner, hour } = await mailing()
    await hour()
    await hour('beans, peas')
    const [run] = await store.runsOf('r1')
    const before = (await runner.waiting(run!.id))!
    const shown = { stepId: before.stepId, fingerprint: before.fingerprint }
    expect(await runner.editDraft(run!.id, shown, { subject: 'Peas', body: 'Peas are in.' })).toEqual({ ok: true })
    // the old yes covers the old text, and an old view cannot write over the new one
    expect(await runner.approve(run!.id, shown)).toMatchObject({ run: { state: 'waiting_for_approval' } })
    expect(await runner.editDraft(run!.id, shown, { subject: 'x', body: 'y' })).toMatchObject({ ok: false })
    expect(box.sent).toEqual([])
    const after = (await runner.waiting(run!.id))!
    expect(await runner.approve(run!.id, { stepId: after.stepId, fingerprint: after.fingerprint })).toMatchObject({ ok: true, run: { state: 'done' } })
    expect(box.sent).toHaveLength(1)
    expect(JSON.stringify(box.sent[0])).toContain('Peas are in.')
  })

  it('emails only the own address, only when switched on, a fixed note and once for a waiting run', async () => {
    const off = await mailing({ ownAddress: 'me@example.org' })
    await off.hour()
    await off.hour('beans, peas')
    expect(off.box.sent).toEqual([])
    expect(await off.runner.emailMe()).toEqual({ address: 'me@example.org', on: false })

    const { box, runner, hour } = await mailing({ ownAddress: 'Me <me@example.org>' })
    expect(await runner.setEmailMe(true)).toBe(true)
    await hour()
    await hour('beans, peas')
    await hour()
    expect(box.sent).toHaveLength(1)
    const sent = JSON.stringify(box.sent[0])
    expect(sent).toContain(EMAIL_ME_SUBJECT)
    expect(sent).toContain(JSON.stringify(EMAIL_ME_BODY).slice(1, -1))
    expect(sent).toContain('me@example.org')
    // nothing of the routine, the page or the draft
    for (const text of ['sam@example.org', 'peas', 'New seeds', 'Hourly']) expect(sent).not.toContain(text)
  })

  it('does not email for a run a person started, and the yes does not carry over to another address', async () => {
    const { box, runner, hour, state } = await mailing({ ownAddress: 'me@example.org' })
    await runner.setEmailMe(true)
    await hour()
    await runner.runNow('r1', 'test')
    expect(box.sent).toEqual([])
    const other = createRoutineRunner({ store: createRoutineStore({ routines: new InMemoryAdapter(), runs: new InMemoryAdapter() }), flows: new InMemoryAdapter(), state, ownAddress: 'new@example.org', steps: { mailSend: { provider: box } } })
    expect(await other.emailMe()).toEqual({ address: 'new@example.org', on: false })
    const none = createRoutineRunner({ store: createRoutineStore({ routines: new InMemoryAdapter(), runs: new InMemoryAdapter() }), flows: new InMemoryAdapter(), state, steps: {} })
    expect(await none.setEmailMe(true)).toBe(false)
    expect(await none.emailMe()).toEqual({ on: false })
  })

  it('does not report a discarded change again', async () => {
    const { box, store, runner, hour } = await mailing()
    await hour() // the first look is never a change
    expect((await hour('beans, peas')).runs).toMatchObject([{ state: 'waiting_for_approval' }])
    const [run] = await store.runsOf('r1')
    expect(run).toMatchObject({ state: 'waiting_for_approval', costUsd: 0.15 })
    expect(box.sent).toEqual([])
    expect(await runner.discard(run!.id)).toMatchObject({ ok: true, run: { state: 'stopped' } })
    expect((await hour()).runs.map((r) => r.state)).toEqual(['done'])
    expect(box.sent).toEqual([])
  })

  it('reports a change again after a run that failed', async () => {
    const { hour } = await mailing({ badDrafts: 1 })
    await hour()
    expect((await hour('beans, peas')).runs).toMatchObject([{ state: 'failed' }])
    expect((await hour()).runs).toMatchObject([{ state: 'waiting_for_approval' }])
  })

  it('sends without asking to an allowed recipient and records the cost', async () => {
    const { box, hour } = await mailing({ routine: { ...page, allowance: { recipients: ['sam@example.org'], revision: page.revision } } })
    await hour()
    expect((await hour('beans, peas')).runs).toMatchObject([{ state: 'done', costUsd: 0.15 }])
    expect(box.sent).toHaveLength(1)
  })

  it('keeps no stored flow, with its page and mail text, once a run is over or its routine removed', async () => {
    const flows = new InMemoryAdapter()
    const keys: string[] = []
    const set = flows.set.bind(flows)
    flows.set = async (key, value) => { keys.push(key); await set(key, value) }
    const store = createRoutineStore({ routines: new InMemoryAdapter(), runs: new InMemoryAdapter() })
    await store.update('r1', () => ({ ...createRoutine({ id: 'r1', name: 'n' }), steps: [{ id: 't', order: 0, title: '', type: 'notify', message: 'private words', inputs: [] }] }))
    const runner = createRoutineRunner({ store, flows, state: new InMemoryAdapter(), steps: { notify: async () => {} } })
    expect(await runner.runNow('r1')).toMatchObject({ ok: true, run: { state: 'done' } })
    expect(keys.length).toBeGreaterThan(0)
    for (const key of keys) expect(await flows.get(key)).toBeFalsy()
  })

  it('sends what was approved, and never in a test run', async () => {
    const { box, store, runner, hour } = await mailing()
    await hour()
    await hour('beans, peas')
    const [run] = await store.runsOf('r1')
    expect(await runner.approve(run!.id, { stepId: 'send', fingerprint: 'not it' })).toMatchObject({ ok: true, run: { state: 'waiting_for_approval' } })
    expect(box.sent).toEqual([])
    const shown = (await runner.waiting(run!.id))!
    expect(await runner.approve(run!.id, shown)).toMatchObject({ ok: true, run: { state: 'done' } })
    expect(box.sent).toHaveLength(1)
    expect(await runner.approve(run!.id, shown)).toMatchObject({ ok: false })
    expect(await runner.runNow('r1', 'test')).toMatchObject({ ok: true, run: { state: 'done' } })
    expect(box.sent).toHaveLength(1)
  })
})

describe('the pretend-changed switch of a test', () => {
  it('answers yes and says so by default, and compares truthfully when switched off', async () => {
    const store = createRoutineStore({ routines: new InMemoryAdapter(), runs: new InMemoryAdapter() })
    const state = new InMemoryAdapter()
    const runner = createRoutineRunner({ store, flows: new InMemoryAdapter(), state, steps: {} })
    await store.update('r1', () => ({
      ...createRoutine({ id: 'r1', name: 'Watch' }),
      steps: [
        { id: 'page', order: 0, title: '', type: 'fetch_page', url: 'https://seeds.example/p' },
        { id: 'new', order: 1, title: '', type: 'changed_since_last', input: 'page' },
      ],
    }))
    const given = { 'https://seeds.example/p': 'Price: 42 EUR' }
    const pretended = await runner.tryOut('r1', given)
    expect(pretended.ok && pretended.run.steps[1]?.output).toMatch(/"yes":true,"assumed":true/)
    const asItIs = await runner.tryOut('r1', given, { pretendChanged: false })
    expect(asItIs.ok && asItIs.run.steps[1]?.output).toMatch(/"yes":false/)
    // the choice is for that test only
    const again = await runner.tryOut('r1', given)
    expect(again.ok && again.run.steps[1]?.output).toMatch(/"assumed":true/)
  })
})

describe('try-out with pasted text', () => {
  it('runs the model steps on what was pasted, sends nothing and shows the whole email', async () => {
    const store = createRoutineStore({ routines: new InMemoryAdapter(), runs: new InMemoryAdapter() })
    const state = new InMemoryAdapter()
    const client = { callChatStructured: async () => ({ content: '{"subject":"Lamp","body":"Now 42 EUR."}' }) } as unknown as ILLMClient
    const runner = createRoutineRunner({ store, flows: new InMemoryAdapter(), state, steps: {}, model: { client, pricing: { backend: 'proxy' } } })
    await store.update('r1', () => ({
      ...createRoutine({ id: 'r1', name: 'Watch' }),
      steps: [
        { id: 'page', order: 0, title: '', type: 'fetch_page', url: 'https://seeds.example/p' },
        { id: 'draft', order: 1, title: '', type: 'write_email', instructions: 'Say it.', inputs: ['page'] },
        { id: 'send', order: 2, title: '', type: 'send_email', draft: 'draft', to: ['sam@example.org'] },
      ],
    }))
    const done = await runner.tryOut('r1', { 'https://seeds.example/p': 'Price: 42 EUR' })
    expect(done.ok && done.run.state).toBe('done')
    expect(done.ok && done.run.steps[0]?.output).toContain('Price: 42 EUR')
    expect(done.ok && done.run.steps[2]?.output).toMatch(/would ask to send.*sam@example\.org.*Lamp.*Now 42 EUR/)
    expect(await state.get('given:r1')).toBeFalsy()
  })
})

describe('watching only one part of a page', () => {
  const setUp = async (verdict: () => string) => {
    const store = createRoutineStore({ routines: new InMemoryAdapter(), runs: new InMemoryAdapter() })
    const asked: string[] = []
    const client = {
      callChatStructured: async (m: { content: string }[]) => {
        asked.push(m.map((x) => x.content).join('\n'))
        return { content: verdict() }
      },
    } as unknown as ILLMClient
    const runner = createRoutineRunner({ store, flows: new InMemoryAdapter(), state: new InMemoryAdapter(), steps: {}, model: { client, pricing: { backend: 'proxy', model: '' } } })
    await store.update('r1', () => hourly([
      { id: 'page', order: 0, title: 'Read', type: 'fetch_page', url: 'https://seeds.example/p' },
      { id: 'changed', order: 1, title: 'Changed?', type: 'changed_since_last', input: 'page', about: 'the price' },
    ]))
    const url = 'https://seeds.example/p'
    const run = async (now: string, before?: string) => {
      const done = await runner.tryOut('r1', { [url]: now }, before === undefined ? {} : { lastTime: { [url]: before } })
      if (!done.ok) throw new Error(done.reason)
      return done.run
    }
    return { run, asked }
  }

  it('asks the model only when the text differs, and takes its answer', async () => {
    let changed = false
    const { run, asked } = await setUp(() => JSON.stringify({ changed }))
    expect((await run('Price: 42 EUR.', 'Price: 42 EUR.')).steps[1]?.output).toMatch(/^\{"yes":false/)
    expect(asked).toHaveLength(0)
    expect((await run('Price: 42 EUR. Updated today.', 'Price: 42 EUR.')).steps[1]?.output).toMatch(/^\{"yes":false/)
    expect(asked).toHaveLength(1)
    expect(asked[0]).toContain('the price')
    changed = true
    expect((await run('Price: 39 EUR.', 'Price: 42 EUR.')).steps[1]?.output).toMatch(/^\{"yes":true,"first":false,"diff":"- Price: 42 EUR/)
  })

  it('does not take an unusable answer as yes or no', async () => {
    const { run } = await setUp(() => 'perhaps')
    const failed = await run('Price: 39 EUR.', 'Price: 42 EUR.')
    expect(failed.state).toBe('failed')
  })
})

describe('removing a routine', () => {
  it('forgets the page text it kept to compare with', async () => {
    const store = createRoutineStore({ routines: new InMemoryAdapter(), runs: new InMemoryAdapter() })
    const state = new InMemoryAdapter()
    const runner = createRoutineRunner({ store, flows: new InMemoryAdapter(), state, steps: {} })
    await store.update('r1', () => ({ ...createRoutine({ id: 'r1', name: 'W' }), steps: [{ id: 'c', order: 0, title: '', type: 'changed_since_last', input: 'p' }] }))
    await state.set('seen:r1/c', { text: 'a page' })
    await runner.remove('r1')
    expect(await state.get('seen:r1/c')).toBeFalsy()
    expect((await store.list()).items).toEqual([])
  })
})
