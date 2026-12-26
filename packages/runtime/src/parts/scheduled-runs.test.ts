import { describe, it, expect } from 'vitest'
import { createScheduledRuns, createStagedMemory } from './scheduled-runs'
import { createAdapterRecordStore, createRunStore } from './run-store'
import { InMemoryAdapter } from '../memory/in-memory'
import type { RecurrenceRule } from './recurrence'

// a plant watering list
interface Plant { id: string; on: boolean; rule: RecurrenceRule; perDayUsd?: number }
interface Watering { id: string; plantId: string; at: number; trigger: string; state: 'open' | 'done' | 'failed' | 'skipped' | 'missed' | 'stopped'; usd: number }

const HOUR = 3_600_000

function world(o: { missed?: 'run_once' | 'skip'; result?: () => Watering['state']; cost?: number; perDayUsd?: number } = {}) {
  let time = Date.parse('2026-03-02T00:00:00Z')
  const items = createAdapterRecordStore<Plant>(new InMemoryAdapter())
  const runs = createAdapterRecordStore<Watering>(new InMemoryAdapter())
  const store = createRunStore<Plant, Watering>({
    items, runs, itemId: (p) => p.id,
    runInfo: (r) => ({ id: r.id, itemId: r.plantId, startedAt: r.at, ended: r.state !== 'open' }),
    exchange: { kind: 'plants', read: (value) => ({ ok: true, value: value as Plant, from: 1, migrated: false }), onImport: (p) => p, withId: (p, id) => ({ ...p, id }), newId: () => 'x' },
  })
  const off: string[] = []
  let n = 0
  const runner = createScheduledRuns<Plant, Watering>({
    store, state: new InMemoryAdapter(), now: () => time, newId: () => `w${n++}`,
    item: (p) => ({ id: p.id, on: p.on, rule: p.rule, missed: o.missed ?? 'run_once', ...(o.perDayUsd !== undefined && { perDayUsd: o.perDayUsd }) }),
    run: (r) => ({ id: r.id, itemId: r.plantId, startedAt: r.at, ended: r.state !== 'open', ...((r.state === 'done' || r.state === 'failed') && { outcome: r.state }), costUsd: r.usd }),
    switched: (p, on) => ({ ...p, on }),
    create: (p, r) => ({ id: r.id, plantId: p.id, at: r.now, trigger: r.trigger, state: 'open', usd: 0 }),
    end: (r, how) => ({ ...r, state: how.state }),
    advance: async (_p, r) => ({ ...r, state: o.result?.() ?? 'done', usd: o.cost ?? 0 }),
    switchedOff: (p) => void off.push(p.id),
  })
  const add = async (rule: RecurrenceRule = { kind: 'hours', every: 1 }) => {
    await store.update('fern', () => ({ id: 'fern', on: false, rule }))
    await runner.setOn('fern', true)
  }
  return { runner, store, off, add, pass: (hours: number) => { time += hours * HOUR }, states: async () => (await runner.tick()).runs.map((r) => [r.state, r.trigger]) }
}

describe('scheduled runs', () => {
  it('runs once when due, and once however many times were missed', async () => {
    const w = world()
    await w.add()
    expect(await w.states()).toEqual([])
    w.pass(1)
    expect(await w.states()).toEqual([['done', 'schedule']])
    expect(await w.states()).toEqual([])
    w.pass(9.5)
    expect(await w.states()).toEqual([['done', 'catch_up']])
    expect(await w.states()).toEqual([])
  })

  it('records missed times instead of running them when the item says skip', async () => {
    const w = world({ missed: 'skip' })
    await w.add()
    w.pass(9.5)
    expect(await w.states()).toEqual([['missed', 'catch_up']])
  })

  it('switches off after three failures in a row, not after two and a success', async () => {
    const results: Watering['state'][] = ['failed', 'failed', 'done', 'failed', 'failed', 'failed']
    const w = world({ result: () => results.shift()! })
    await w.add()
    for (let i = 0; i < 5; i++) { w.pass(1); await w.runner.tick() }
    expect(w.off).toEqual([])
    w.pass(1)
    await w.runner.tick()
    expect(w.off).toEqual(['fern'])
    // the reason stays with the item until a person switches it
    expect(await w.runner.switchedOffReason('fern')).toBe('switched off after 3 failed runs in a row')
    await w.runner.setOn('fern', true)
    expect(await w.runner.switchedOffReason('fern')).toBeUndefined()
    await w.runner.setOn('fern', false)
    expect((await w.store.get('fern'))).toMatchObject({ value: { on: false } })
  })

  it('skips a run once the day has cost its limit, until a day has passed', async () => {
    const w = world({ cost: 0.6, perDayUsd: 1 })
    await w.add()
    const got: string[] = []
    for (let i = 0; i < 3; i++) { w.pass(1); got.push((await w.states())[0]![0]!) }
    expect(got).toEqual(['done', 'done', 'skipped'])
    w.pass(24)
    expect((await w.states())[0]![0]).toBe('done')
  })

  it('does nothing while paused and catches nothing up afterwards', async () => {
    const w = world()
    await w.add()
    await w.runner.pauseAll(true)
    w.pass(5)
    expect(await w.runner.tick()).toMatchObject({ paused: true, runs: [] })
    await w.runner.pauseAll(false)
    expect(await w.states()).toEqual([])
    w.pass(1)
    expect(await w.states()).toEqual([['done', 'schedule']])
  })

  it('keeps one open run per item', async () => {
    const w = world({ result: () => 'open' })
    await w.add()
    w.pass(1)
    await w.runner.tick()
    w.pass(1)
    expect((await w.states()).map((s) => s[0])).toEqual(['skipped'])
    expect(await w.runner.runNow('fern')).toMatchObject({ ok: false })
  })

  it('ends a run that was cut off, so that the next one is not refused', async () => {
    const w = world()
    await w.add()
    // what a closed app leaves behind
    await w.store.saveRun({ id: 'cut', plantId: 'fern', at: 0, trigger: 'person', state: 'open', usd: 0 })
    expect((await w.runner.recover('fern')).map((r) => [r.id, r.state])).toEqual([['cut', 'done']])
    await w.store.saveRun({ id: 'cut2', plantId: 'fern', at: 0, trigger: 'person', state: 'open', usd: 0 })
    expect(await w.runner.runNow('fern')).toMatchObject({ ok: true })
    expect((await w.store.getRun('cut2'))).toMatchObject({ value: { state: 'done' } })
  })

  it('records a cut-off run as stopped, without doing its work again', async () => {
    const w = world({ result: () => 'stopped' })
    await w.add()
    await w.store.saveRun({ id: 'cut', plantId: 'fern', at: 0, trigger: 'person', state: 'open', usd: 0 })
    expect((await w.runner.recover('fern')).map((r) => r.state)).toEqual(['stopped'])
    expect(await w.runner.recover('fern')).toEqual([])
  })

  it('keeps what was staged only when committed', async () => {
    const memory = new InMemoryAdapter()
    const staged = createStagedMemory(memory, 'a')
    await staged.set('seen', 'new')
    expect(await memory.get('seen')).toBeUndefined()
    await staged.drop()
    await staged.commit()
    expect(await memory.get('seen')).toBeUndefined()
    await staged.set('seen', 'new')
    await staged.commit()
    expect(await memory.get('seen')).toBe('new')
  })
})
