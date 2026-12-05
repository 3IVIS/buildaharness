import { describe, it, expect } from 'vitest'
import { InMemoryAdapter, type FsBackend } from '@buildaharness/runtime'
import { savePlan, loadPlanRecord, deletePlanFiles, type PlanRecord } from './plan-store.js'
import { saveGoalGraphRecord, loadGoalGraphRecord, deleteGoalGraphRecord, type GoalGraphRecord } from './goal-graph-store.js'

// Pins the files these stores write, byte for byte, so that the storage under them can change without the stored format changing.

function fakeBackend(): FsBackend & { files: Map<string, string>; dirs: string[]; renames: [string, string][] } {
  const files = new Map<string, string>()
  const dirs: string[] = []
  const renames: [string, string][] = []
  return {
    files, dirs, renames,
    async readTextFile(path) { return files.get(path) },
    async writeTextFile(path, contents) { files.set(path, contents) },
    async removeFile(path) { files.delete(path) },
    async mkdir(path) { dirs.push(path) },
    async readDir() { return [] },
    async rename(from, to) {
      const c = files.get(from)
      if (c === undefined) throw new Error('ENOENT')
      files.delete(from)
      files.set(to, c)
      renames.push([from, to])
    },
  }
}

const plan: PlanRecord = {
  templateName: 'project_planning',
  successCriteria: 'Ship.',
  rationale: 'Because.',
  tasks: [{ id: 't1', description: 'Do it', depends_on: [], status: 'PENDING', riskLevel: 'LOW' }],
  mode: 'active',
  executingOnPlan: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
}

const PLAN_JSON = `{
  "templateName": "project_planning",
  "successCriteria": "Ship.",
  "rationale": "Because.",
  "tasks": [
    {
      "id": "t1",
      "description": "Do it",
      "depends_on": [],
      "status": "PENDING",
      "riskLevel": "LOW"
    }
  ],
  "mode": "active",
  "executingOnPlan": true,
  "createdAt": "2026-01-01T00:00:00.000Z",
  "updatedAt": "2026-01-01T00:00:00.000Z"
}`

describe('plan file format', () => {
  it('writes <root>/.buildaharness/plans/<id>.plan.json and .plan.md, via temp files and rename, with a pretty JSON body and no trailing newline', async () => {
    const backend = fakeBackend()
    await savePlan(new InMemoryAdapter(), 's1', plan, { backend, workspaceRoot: '/w' })
    expect(backend.dirs).toEqual(['/w/.buildaharness/plans'])
    expect([...backend.files.keys()].sort()).toEqual(['/w/.buildaharness/plans/s1.plan.json', '/w/.buildaharness/plans/s1.plan.md'])
    expect(backend.files.get('/w/.buildaharness/plans/s1.plan.json')).toBe(PLAN_JSON)
    expect(backend.renames.map(([f, t]) => [f.replace(/\.tmp-.+$/, '.tmp-X'), t])).toEqual([
      ['/w/.buildaharness/plans/s1.plan.json.tmp-X', '/w/.buildaharness/plans/s1.plan.json'],
      ['/w/.buildaharness/plans/s1.plan.md.tmp-X', '/w/.buildaharness/plans/s1.plan.md'],
    ])
  })

  it('names the file of an id that needed rewriting with the id as safe text plus an FNV-1a hash of the original', async () => {
    const backend = fakeBackend()
    await savePlan(new InMemoryAdapter(), 'a/b', plan, { backend, workspaceRoot: '/w' })
    const h = expectedHash('a/b')
    expect([...backend.files.keys()].sort()).toEqual([`/w/.buildaharness/plans/a_b-${h}.plan.json`, `/w/.buildaharness/plans/a_b-${h}.plan.md`])
  })

  it('reads back a file in the pre-mode shape and a hand-edited one; ignores a wrong-shaped one', async () => {
    const backend = fakeBackend()
    const fsP = { backend, workspaceRoot: '/w' }
    const file = '/w/.buildaharness/plans/s1.plan.json'
    backend.files.set(file, JSON.stringify({ templateName: 't', successCriteria: 'c', tasks: [], status: 'active', createdAt: 'a', updatedAt: 'b' }))
    expect(await loadPlanRecord(new InMemoryAdapter(), 's1', fsP)).toEqual({ templateName: 't', successCriteria: 'c', rationale: '', tasks: [], mode: 'active', executingOnPlan: true, createdAt: 'a', updatedAt: 'b' })
    backend.files.set(file, '{"tasks":[{"id":1}]}')
    expect(await loadPlanRecord(new InMemoryAdapter(), 's1', fsP)).toBeNull()
    backend.files.set(file, 'not json')
    expect(await loadPlanRecord(new InMemoryAdapter(), 's1', fsP)).toBeNull()
    expect(backend.files.get(file)).toBe('not json') // a corrupt file is left alone
  })

  it('deletes both files', async () => {
    const backend = fakeBackend()
    const fsP = { backend, workspaceRoot: '/w' }
    await savePlan(new InMemoryAdapter(), 's1', plan, fsP)
    await deletePlanFiles(fsP, 's1')
    expect(backend.files.size).toBe(0)
  })
})

function expectedHash(id: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 0x01000193) >>> 0
  return h.toString(16)
}

const graph: GoalGraphRecord = { threads: [], activeThreadId: null, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' }
const GRAPH_JSON = `{
  "threads": [],
  "activeThreadId": null,
  "createdAt": "2026-01-01T00:00:00.000Z",
  "updatedAt": "2026-01-01T00:00:00.000Z"
}`

describe('goal graph file format', () => {
  it('writes <root>/.buildaharness/goals/<id>.goalgraph.json via a temp file and rename', async () => {
    const backend = fakeBackend()
    const fsP = { backend, workspaceRoot: '/w' }
    await saveGoalGraphRecord(new InMemoryAdapter(), 's1', graph, fsP)
    expect(backend.dirs).toEqual(['/w/.buildaharness/goals'])
    expect([...backend.files.keys()]).toEqual(['/w/.buildaharness/goals/s1.goalgraph.json'])
    expect(backend.files.get('/w/.buildaharness/goals/s1.goalgraph.json')).toBe(GRAPH_JSON)
    expect(backend.renames).toHaveLength(1)
    expect(await loadGoalGraphRecord(new InMemoryAdapter(), 's1', fsP)).toEqual(graph)
  })

  it('uses the same hashed name for an id that needed rewriting, leaves a corrupt file alone, and deletes the file', async () => {
    const backend = fakeBackend()
    const fsP = { backend, workspaceRoot: '/w' }
    await saveGoalGraphRecord(new InMemoryAdapter(), 'a/b', graph, fsP)
    const path = `/w/.buildaharness/goals/a_b-${expectedHash('a/b')}.goalgraph.json`
    expect(backend.files.has(path)).toBe(true)
    backend.files.set(path, '{"threads":3}')
    const memory = new InMemoryAdapter()
    expect(await loadGoalGraphRecord(memory, 'a/b', fsP)).toBeNull()
    expect(backend.files.get(path)).toBe('{"threads":3}')
    await deleteGoalGraphRecord(memory, 'a/b', fsP)
    expect(backend.files.size).toBe(0)
  })
})
