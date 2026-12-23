// @vitest-environment node
// (it resolves files from import.meta.url, which the repository-wide run's browser-like environment does not give a file address)
import 'fake-indexeddb/auto'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { IndexedDBAdapter, InMemoryAdapter } from '@buildaharness/runtime'
import { describe, expect, it } from 'vitest'
import { createPlanStoreService } from './plan-service.js'
import type { PlanStoreService } from './plan-service.js'
import type { Workplan } from './model.js'

const content = ({ revision: _revision, ...rest }: Workplan) => rest

async function seeded() {
  const memory = new InMemoryAdapter()
  const service = createPlanStoreService({ memory })
  const { id } = await service.create('Recipe book')
  await service.apply(id, [{ op: 'add_task', id: 't1', title: 'Collect' }, { op: 'add_task', id: 't2', title: 'Test' }, { op: 'add_link', from: 't1', to: 't2' }], { by: 'person', label: 'start' })
  return { memory, service, id }
}

const plan = async (service: PlanStoreService, id: string) => (await service.load(id))!

describe('plan store service', () => {
  it('saves at once, and another service reads the same plan', async () => {
    const { memory, id } = await seeded()
    const other = createPlanStoreService({ memory })
    expect(await other.list()).toEqual([{ id, title: 'Recipe book' }])
    expect((await plan(other, id)).tasks.map((t) => t.title)).toEqual(['Collect', 'Test'])
  })

  it('undoes one change as one step, restores exactly, and redoes it', async () => {
    const { service, id } = await seeded()
    const before = await plan(service, id)
    await service.apply(id, [{ op: 'remove_task', id: 't1' }, { op: 'update_plan', goal: 'A book' }], { by: 'person', label: 'cut' })
    const after = await plan(service, id)
    expect(after.links).toEqual([])

    expect(await service.undo(id)).toMatchObject({ ok: true, label: 'cut' })
    const undone = await plan(service, id)
    expect(content(undone)).toEqual(content(before))
    expect(undone.revision).toBeGreaterThan(after.revision)

    expect(await service.redo(id)).toMatchObject({ ok: true, label: 'cut' })
    expect(content(await plan(service, id))).toEqual(content(after))
    expect((await service.undo(id)).ok).toBe(true)
    expect(content(await plan(service, id))).toEqual(content(before))
  })

  it('has nothing to redo after a new change, and nothing to undo at the start', async () => {
    const { service, id } = await seeded()
    await service.undo(id)
    expect(await service.undo(id)).toMatchObject({ ok: false })
    await service.apply(id, [{ op: 'add_task', id: 't9', title: 'Print' }], { by: 'person', label: 'add' })
    expect(await service.redo(id)).toMatchObject({ ok: false })
  })

  it('refuses a stale or broken batch and changes nothing', async () => {
    const { service, id } = await seeded()
    const before = await plan(service, id)
    expect(await service.apply(id, [{ op: 'remove_task', id: 't1' }], { by: 'model', label: 'x', baseRevision: 0 })).toMatchObject({ ok: false, stale: true })
    expect(await service.apply(id, [{ op: 'remove_task', id: 't2' }, { op: 'remove_task', id: 'nope' }], { by: 'model', label: 'x' })).toMatchObject({ ok: false })
    expect(await plan(service, id)).toEqual(before)
    expect(await service.history(id)).toHaveLength(1)
  })

  it('runs writes to one plan one after another', async () => {
    const { memory, service, id } = await seeded()
    const other = createPlanStoreService({ memory })
    await Promise.all([1, 2, 3, 4, 5, 6].map((n) => (n % 2 ? service : other).apply(id, [{ op: 'add_task', id: `x${n}`, title: `${n}` }], { by: 'person', label: `${n}` })))
    await Promise.all([service.create('A'), other.create('B')])
    expect((await plan(service, id)).tasks).toHaveLength(8)
    expect(await service.list()).toHaveLength(3)
  })

  it('edits the record and issues through the declared operations, with undo', async () => {
    const { service, id } = await seeded()
    await service.addRecordEntry(id, 'decisions', 'Soups first')
    await service.applyRecordOp(id, 'editDecision', 'd1', 'Salads first')
    expect((await plan(service, id)).record.decisions.map((d) => d.text)).toEqual(['Salads first'])
    expect(await service.applyRecordOp(id, 'dismissIssue', 'none')).toMatchObject({ ok: false, reasons: [{ reason: 'There is no issue none.' }] })
    await service.applyRecordOp(id, 'deleteDecision', 'd1')
    await service.undo(id)
    expect((await plan(service, id)).record.decisions.map((d) => d.text)).toEqual(['Salads first'])
  })

  it('restores a saved version, keeps the present one, and undoes the restore', async () => {
    const { service, id } = await seeded()
    const saved = await plan(service, id)
    await service.saveSnapshot(id, 'first draft')
    await service.apply(id, [{ op: 'remove_task', id: 't2' }], { by: 'person', label: 'cut' })
    const present = await plan(service, id)

    expect(await service.restoreSnapshot(id, 0)).toMatchObject({ ok: true, changed: true })
    expect(content(await plan(service, id))).toEqual(content(saved))
    expect((await service.snapshots(id)).map((s) => s.kind)).toEqual(['named', 'before_restore'])
    await service.undo(id)
    expect(content(await plan(service, id))).toEqual(content(present))
    expect(await service.restoreSnapshot(id, 9)).toMatchObject({ ok: false })
  })

  it('refuses a damaged record, and removing a plan leaves nothing behind', async () => {
    const { memory, service, id } = await seeded()
    const stored = (await memory.get(`planner:plan:${id}`)) as { plan: { tasks: unknown } }
    await memory.set(`planner:plan:${id}`, { ...stored, plan: { ...stored.plan, tasks: 'gone' } })
    await expect(service.load(id)).rejects.toThrow(`Plan ${id} could not be read`)
    await service.remove(id)
    expect(await service.list()).toEqual([])
    expect(await memory.get(`planner:log:${id}:index`)).toBeFalsy()
  })

  it('works the same on IndexedDB', async () => {
    const service = createPlanStoreService({ memory: new IndexedDBAdapter({ namespace: 'planner-test' }) })
    const { id } = await service.create('Kept')
    await service.apply(id, [{ op: 'add_task', id: 't1', title: 'Collect' }], { by: 'person', label: 'add' })
    const reopened = createPlanStoreService({ memory: new IndexedDBAdapter({ namespace: 'planner-test' }) })
    expect((await plan(reopened, id)).tasks).toHaveLength(1)
    expect(await reopened.undo(id)).toMatchObject({ ok: true, label: 'add' })
    expect((await plan(reopened, id)).tasks).toEqual([])
  })

  const generator = fileURLToPath(new URL('../../../app-generator/dist/index.js', import.meta.url))
  it.skipIf(!existsSync(generator))('has a generated operations file that matches its design', () => {
    const script = fileURLToPath(new URL('../../../../scripts/gen-plan-ops.mjs', import.meta.url))
    expect(() => execFileSync(process.execPath, [script, '--check'], { stdio: 'pipe' })).not.toThrow()
  })
})
