import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { InMemoryAdapter } from '../memory/in-memory'
import type { FsBackend } from '../memory/fs-backend'
import { abandonedPlan, activatedPlan, cancelledTaskPlan, computePlanPosition, createPlanStore, editedTaskPlan, formatPlanProgress, hasPlanTasks, nextPendingTask, planCompletionPct, stagedPlan, updatePlanFromRun, type PlanRecordBase, type PlanTaskBase } from './plans'

interface MyTask extends PlanTaskBase { owner?: string }
interface MyPlan extends PlanRecordBase<MyTask> { extra?: string }

const plan = (over: Partial<MyPlan> = {}): MyPlan => ({
  templateName: 't',
  successCriteria: 'done',
  tasks: [
    { id: 'a', description: 'A', depends_on: [], status: 'PENDING', owner: 'me' },
    { id: 'b', description: 'B', depends_on: ['a'], status: 'PENDING' },
  ],
  mode: 'drafting',
  executingOnPlan: false,
  updatedAt: 'old',
  extra: 'kept',
  ...over,
})

function backend(): FsBackend & { files: Map<string, string> } {
  const files = new Map<string, string>()
  return {
    files,
    async readTextFile(p) { return files.get(p) },
    async writeTextFile(p, c) { files.set(p, c) },
    async removeFile(p) { files.delete(p) },
    async mkdir() {},
    async readDir() { return [] },
    async rename(from, to) { files.set(to, files.get(from)!); files.delete(from) },
  }
}

describe('plan transitions', () => {
  beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}) })
  afterEach(() => { vi.restoreAllMocks() })
  const now = () => 'NOW'

  it('stage, activate and abandon change mode and keep every other field', () => {
    const staged = stagedPlan(plan(), now)
    expect(staged).toMatchObject({ mode: 'awaiting_approval', updatedAt: 'NOW', extra: 'kept' })
    expect(typeof staged.planApprovalId).toBe('string')
    const active = activatedPlan(staged, now)
    expect(active).toMatchObject({ mode: 'active', executingOnPlan: true, planApprovalId: undefined })
    expect(abandonedPlan(active, now)).toMatchObject({ mode: 'abandoned', executingOnPlan: false })
  })

  it('cancel makes the task complete and flagged; edit only rewrites the description', () => {
    const c = cancelledTaskPlan(plan(), 'a', now)
    expect(c.tasks[0]).toMatchObject({ status: 'COMPLETE', cancelled: true, owner: 'me' })
    expect(planCompletionPct(c)).toBe(0)
    const e = editedTaskPlan(plan(), 'b', 'B2', now)
    expect(e.tasks[1]).toMatchObject({ description: 'B2', status: 'PENDING' })
  })

  it('a run folds statuses: RUNNING rests as PENDING, a note lives only while FAILED, all complete is done', () => {
    const run = updatePlanFromRun(plan({ mode: 'active', executingOnPlan: true }), [{ id: 'a', status: 'FAILED' }, { id: 'b', status: 'RUNNING' }], { a: 'why' }, now)
    expect(run.tasks.map((t) => [t.status, t.statusNote])).toEqual([['FAILED', 'why'], ['PENDING', undefined]])
    const again = updatePlanFromRun(run, [{ id: 'a', status: 'FAILED' }], undefined, now)
    expect(again.tasks[0].statusNote).toBe('why')
    const done = updatePlanFromRun(again, [{ id: 'a', status: 'COMPLETE' }, { id: 'b', status: 'COMPLETE' }], undefined, now)
    expect(done).toMatchObject({ mode: 'done', executingOnPlan: false })
    expect(done.tasks[0].statusNote).toBeUndefined()
  })

  it('progress: percent ignores cancelled tasks, position follows RUNNING then last COMPLETE, next pending, text', () => {
    expect(planCompletionPct({ tasks: [] })).toBe(0)
    const p = plan()
    expect(computePlanPosition(p, [{ id: 'a', status: 'COMPLETE' }, { id: 'b', status: 'RUNNING' }])).toMatchObject({ stepIndex: 2, stepCount: 2, completionPct: 50 })
    expect(computePlanPosition(p, [{ id: 'a', status: 'COMPLETE' }])).toMatchObject({ stepIndex: 1 })
    expect(computePlanPosition({ ...p, tasks: [] }, [])).toBeNull()
    expect(nextPendingTask(p)?.id).toBe('a')
    expect(formatPlanProgress(p)).toContain('○ [PENDING] a — A')
    expect(planCompletionPct(cancelledTaskPlan(cancelledTaskPlan(p, 'a'), 'b'))).toBe(100)
  })

  it('hasPlanTasks rejects wrong shapes', () => {
    expect(hasPlanTasks({ tasks: [{ id: 'x' }] })).toBe(false)
    expect(hasPlanTasks({})).toBe(false)
    expect(hasPlanTasks(plan())).toBe(true)
  })
})

describe('plan store', () => {
  beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}) })
  afterEach(() => { vi.restoreAllMocks() })

  it('memory alone: save, load, loadActive only for active', async () => {
    const store = createPlanStore<MyPlan>({ memory: new InMemoryAdapter() })
    expect(await store.load('s')).toBeNull()
    await store.save('s', plan())
    expect((await store.load('s'))?.mode).toBe('drafting')
    expect(await store.loadActive('s')).toBeNull()
    const staged = await store.stage('s', (await store.load('s'))!)
    const active = await store.activate('s', staged)
    expect((await store.loadActive('s'))?.updatedAt).toBe(active.updatedAt)
    await store.abandon('s', active)
    expect(await store.loadActive('s')).toBeNull()
  })

  it('a mirror writes the JSON and a view through temp files; the file wins on load and memory catches up', async () => {
    const fs = backend()
    const memory = new InMemoryAdapter()
    const store = createPlanStore<MyPlan>({ memory, mirror: { backend: fs, dir: '/w', view: { suffix: '.plan.md', render: (p) => `mode ${p.mode}\n` } } })
    await store.save('a/b', plan())
    const names = [...fs.files.keys()]
    expect(names.some((n) => n.startsWith('/w/a_b-') && n.endsWith('.plan.json'))).toBe(true)
    expect(names.some((n) => n.endsWith('.plan.md'))).toBe(true)
    const jsonPath = names.find((n) => n.endsWith('.plan.json'))!
    fs.files.set(jsonPath, JSON.stringify(plan({ successCriteria: 'hand edited' })))
    expect((await store.load('a/b'))?.successCriteria).toBe('hand edited')
    expect(((await memory.get('plan:a/b')) as MyPlan).successCriteria).toBe('hand edited')
    await store.deleteFiles('a/b')
    expect(fs.files.size).toBe(0)
  })

  it('a wrong-shaped file is ignored and memory is used; an older stored format is upgraded', async () => {
    const fs = backend()
    const memory = new InMemoryAdapter()
    await memory.set('plan:s', { old: true, tasks: [] })
    const store = createPlanStore<MyPlan>({ memory, mirror: { backend: fs, dir: '/w' }, upgrade: (v) => ({ ...plan(), ...(v as object), extra: 'upgraded' }) })
    fs.files.set('/w/s.plan.json', '{"tasks":[1]}')
    expect((await store.load('s'))?.extra).toBe('upgraded')
  })

  it('a failing mirror write is logged and memory still gets the plan', async () => {
    const fs = backend()
    fs.writeTextFile = async () => { throw new Error('disk') }
    const memory = new InMemoryAdapter()
    const store = createPlanStore<MyPlan>({ memory, mirror: { backend: fs, dir: '/w' } })
    await store.save('s', plan())
    expect(await memory.get('plan:s')).toBeTruthy()
    expect(console.error).toHaveBeenCalled()
  })

  it('recordRun folds and saves', async () => {
    const store = createPlanStore<MyPlan>({ memory: new InMemoryAdapter() })
    const updated = await store.recordRun('s', plan({ mode: 'active' }), [{ id: 'a', status: 'COMPLETE' }, { id: 'b', status: 'COMPLETE' }])
    expect(updated.mode).toBe('done')
    expect((await store.load('s'))?.mode).toBe('done')
  })
})
