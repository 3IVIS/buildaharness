import { describe, it, expect } from 'vitest'
import { raceAbort, TurnAbortedError } from '../stop'
import { createActivityLog, typicalMs, usuallyText, summarizeActivity, activityReport, addRecord, MAX_ACTIVITY_RECORDS, type JobRecord } from './activity-log'
import { createJobRunner, type JobContext, type JobEvent } from './job'
import { createMemorySettingsStore, type SettingsStore } from './settings-store'
import { checklistAt, elapsedText, recentResults, stageSentence } from './work-progress'
import { gate } from './fs.fixture'

const tick = () => new Promise((r) => setTimeout(r, 0))

function setup() {
  const store = createMemorySettingsStore()
  const activity = createActivityLog(store, 'app:activity')
  let time = 1000
  const spend = { usd: 1, calls: 2 }
  const runner = createJobRunner({ clock: () => (time += 10), spend: { snapshot: () => ({ ...spend }) }, activity, pending: { store, key: 'pending' } })
  return { store, activity, runner, spend }
}

describe('job', () => {
  it('reports progress, notes and text, replays the latest progress, and records no words', async () => {
    const { runner, activity, spend, store } = setup()
    const hold = gate()
    const job = runner.start('verify', async (ctx) => {
      ctx.progress({ kind: 'stage', label: 'reading', step: 0 })
      ctx.progress({ kind: 'count', label: 'claims', done: 1, total: 2 })
      await hold.promise
      ctx.note('Backed', 'good')
      ctx.text('chunk')
      spend.usd += 0.5
      spend.calls += 3
      return 42
    }, { label: 'Check my secret article' })
    await tick()
    const events: JobEvent[] = []
    job.subscribe(() => { throw new Error('bad listener') })
    job.subscribe((async () => { throw new Error('bad async listener') }) as unknown as () => void)
    job.subscribe((e) => events.push(e))
    expect(events).toEqual([{ kind: 'count', label: 'claims', done: 1, total: 2 }])
    expect(await runner.interrupted()).toBeUndefined() // running here
    hold.open()
    expect(await job.done).toMatchObject({ status: 'done', value: 42, stopRequested: false, usd: 0.5, calls: 3 })
    expect(events.map((e) => e.kind)).toEqual(['count', 'note', 'text', 'end'])
    await job.recorded
    expect(await activity.read()).toMatchObject([{ kind: 'verify', outcome: 'done', usd: 0.5, calls: 3 }])
    expect(JSON.stringify(await activity.read())).not.toContain('secret')
    expect(await store.getSetting('pending')).toEqual({})
    const late: JobEvent[] = []
    job.subscribe((e) => late.push(e))
    expect(late.at(-1)).toEqual({ kind: 'end', outcome: 'done' })
    job.stop('hard')
  })

  it('a stop before the work begins means it never runs', async () => {
    for (const how of ['soft', 'hard'] as const) {
      const { runner } = setup()
      let ran = false
      const job = runner.start('k', async () => { ran = true })
      job.stop(how)
      expect(await job.done).toMatchObject({ status: 'stopped' })
      expect(ran).toBe(false)
    }
  })

  it('soft stop ends at the next boundary and leaves the signal alone', async () => {
    const { runner } = setup()
    const hold = gate()
    const steps: number[] = []
    let aborted: boolean | undefined
    const job = runner.start('k', async (ctx) => {
      for (let i = 0; i < 5; i++) {
        ctx.checkpoint()
        await hold.promise
        steps.push(i)
        aborted = ctx.signal.aborted
      }
    })
    await tick()
    job.stop('soft')
    hold.open()
    expect(await job.done).toMatchObject({ status: 'stopped' })
    expect(steps).toEqual([0])
    expect(aborted).toBe(false)
  })

  it('a stop during the last step finishes and says a stop was asked for', async () => {
    const { runner } = setup()
    const hold = gate()
    const job = runner.start('k', async () => { await hold.promise; return 'x' })
    await tick()
    job.stop('soft')
    hold.open()
    expect(await job.done).toMatchObject({ status: 'done', value: 'x', stopRequested: true })
  })

  it('hard stop ends the wait at once; abandoned work cannot report and stops at its next boundary', async () => {
    const { runner } = setup()
    const hold = gate()
    let context!: JobContext
    const after: string[] = []
    const job = runner.start('k', async (ctx) => {
      context = ctx
      await hold.promise
      ctx.progress({ kind: 'stage', label: 'late' })
      ctx.checkpoint()
      after.push('ran on')
    })
    const events: JobEvent[] = []
    job.subscribe((e) => events.push(e))
    await tick()
    job.stop('soft')
    job.stop('hard')
    job.stop('soft')
    expect(await job.done).toMatchObject({ status: 'stopped' })
    expect(context.signal.aborted).toBe(true)
    hold.open()
    await tick()
    expect(after).toEqual([])
    expect(events).toEqual([{ kind: 'stop', how: 'soft' }, { kind: 'stop', how: 'hard' }, { kind: 'end', outcome: 'stopped' }])
  })

  it('hard stop with onHardStop "wait" lets the step finish', async () => {
    const { runner } = setup()
    const hold = gate()
    let settled = false
    const job = runner.start('k', async () => { await hold.promise; return 1 }, { onHardStop: 'wait' })
    void job.done.then(() => { settled = true })
    await tick()
    job.stop('hard')
    await tick()
    expect(settled).toBe(false)
    hold.open()
    expect(await job.done).toMatchObject({ status: 'done', stopRequested: true })
  })

  it('a stop thrown or an aborted request is stopped; any other error is failed, even after a stop', async () => {
    const { runner, activity } = setup()
    expect(await runner.start('a', async () => { throw new TurnAbortedError() }).done).toMatchObject({ status: 'stopped' })
    const named = Object.assign(new Error('Stopped'), { name: 'StoppedError' })
    expect(await runner.start('b', async () => { throw named }).done).toMatchObject({ status: 'stopped' })
    const job = runner.start('c', async (ctx) => {
      await raceAbort(new Promise((r) => setTimeout(r, 1000)), ctx.signal).catch(() => { throw Object.assign(new Error('aborted'), { name: 'AbortError' }) })
    }, { onHardStop: 'wait' })
    await tick()
    job.stop('hard')
    expect(await job.done).toMatchObject({ status: 'stopped' })
    const hold = gate()
    const failing = runner.start('d', async () => { await hold.promise })
    await tick()
    failing.stop('soft')
    const boom = new Error('boom')
    hold.fail(boom)
    expect(await failing.done).toMatchObject({ status: 'failed', error: boom })
    const sync = runner.start('e', () => { throw boom })
    expect(await sync.done).toMatchObject({ status: 'failed' })
    await sync.recorded
    expect((await activity.read()).map((r) => r.outcome)).toEqual(['stopped', 'stopped', 'stopped', 'failed', 'failed'])
  })

  it('a failing store or spend reading never fails the job', async () => {
    const broken: SettingsStore = { getSetting: async () => { throw new Error('x') }, setSetting: async () => { throw new Error('x') } }
    const runner = createJobRunner({ activity: createActivityLog(broken, 'a'), pending: { store: broken, key: 'p' }, spend: { snapshot: () => { throw new Error('x') } } })
    const job = runner.start('k', async () => 1)
    expect(await job.done).toMatchObject({ status: 'done', usd: 0 })
    await job.recorded
    expect(await runner.interrupted()).toBeUndefined()
  })

  it('tells of a job that never ended, once cleared no more, and reads the old string marker', async () => {
    const { runner, store } = setup()
    runner.start('draft', () => new Promise(() => undefined), { label: 'Draft it' })
    await tick()
    const restarted = createJobRunner({ pending: { store, key: 'pending' } })
    expect(await restarted.interrupted()).toMatchObject({ kind: 'draft', label: 'Draft it' })
    // a new job there does not erase what is not yet told
    await restarted.start('other', async () => 1).recorded
    expect(await restarted.interrupted()).toMatchObject({ kind: 'draft' })
    await restarted.clearInterrupted()
    expect(await restarted.interrupted()).toBeUndefined()
    await store.setSetting('pending', 'Check claims')
    expect(await restarted.interrupted()).toEqual({ kind: 'other', label: 'Check claims', startedAt: '' })
    await store.setSetting('pending', '')
    expect(await restarted.interrupted()).toBeUndefined()
  })

  it('jobs that end together are all recorded and leave no marker', async () => {
    const { runner, activity, store } = setup()
    const jobs = ['a', 'b', 'c', 'd'].map((k) => runner.start(k, async () => k))
    await Promise.all(jobs.map((j) => j.recorded))
    expect((await activity.read()).map((r) => r.kind).sort()).toEqual(['a', 'b', 'c', 'd'])
    expect(await store.getSetting('pending')).toEqual({})
  })
})

describe('activity log and progress display (moved from Write)', () => {
  const job = (kind: string, outcome: JobRecord['outcome'], ms: number, usd = 0.01, at = '2026-10-22T10:00:00.000Z'): JobRecord => ({ at, kind, outcome, ms, usd, calls: 1 })

  it('summarises per kind', () => {
    const s = summarizeActivity([job('edit', 'done', 5000), job('edit', 'done', 9000), job('edit', 'stopped', 1000), job('verify', 'failed', 3000, 0.1, '2026-10-23T09:00:00.000Z')])
    expect(s).toMatchObject({ jobs: 4, days: 2, doneRate: 0.5 })
    expect(s.kinds[0]).toMatchObject({ kind: 'edit', runs: 3, done: 2, stopped: 1, failed: 0, medianMs: 5000 })
    expect(activityReport(s)).toContain('edit: 3 runs (2 finished, 1 stopped, 0 failed), typically 5.0 s')
    expect(activityReport(summarizeActivity([]))).toBe('No jobs yet.')
  })
  it('keeps the newest, under its key, dropping malformed ones', async () => {
    let r: JobRecord[] = []
    for (let i = 0; i < MAX_ACTIVITY_RECORDS + 5; i++) r = addRecord(r, job('edit', 'done', i))
    expect(r).toHaveLength(MAX_ACTIVITY_RECORDS)
    const store = createMemorySettingsStore()
    await store.setSetting('mail:activity', [job('edit', 'done', 1), { nonsense: true }])
    const log = createActivityLog(store, 'mail:activity')
    await Promise.all([log.record(job('draft', 'done', 2)), log.record(job('verify', 'done', 3))])
    expect((await log.read()).map((x) => x.kind)).toEqual(['edit', 'draft', 'verify'])
  })
  it('says the typical time only with enough runs, rounded', () => {
    const r = [job('edit', 'done', 10000), job('edit', 'done', 30000), job('edit', 'stopped', 1)]
    expect(typicalMs(r, 'edit')).toBeUndefined()
    expect(typicalMs([...r, job('edit', 'done', 20000)], 'edit')).toBe(20000)
    expect(usuallyText(3000)).toBeUndefined()
    expect(usuallyText(21800)).toBe('Usually about 20 s')
    expect(usuallyText(95000)).toBe('Usually about 1 min 30 s')
  })
  it('shows the checklist, the time and the newest lines', () => {
    const plan = { steps: ['Reading', 'Writing'] }
    expect(checklistAt(plan, 1).map((i) => i.state)).toEqual(['done', 'current'])
    expect(stageSentence(plan, 7)).toBe('Writing…')
    expect(stageSentence({ steps: [] }, 0)).toBeUndefined()
    expect(elapsedText(3999)).toBeUndefined()
    expect(elapsedText(125_000)).toBe('2m 05s')
    let lines = [] as { text: string; tone: 'good' }[]
    for (let i = 0; i < 7; i++) lines = recentResults(lines, { text: String(i), tone: 'good' }) as typeof lines
    expect(lines.map((l) => l.text)).toEqual(['3', '4', '5', '6'])
  })
})
