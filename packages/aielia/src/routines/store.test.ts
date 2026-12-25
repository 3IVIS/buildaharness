import { afterEach, describe, expect, it } from 'vitest'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { InMemoryAdapter, type LockFiles } from '@buildaharness/runtime'
import { nodeFsBackend, nodeProcessAlive } from '@buildaharness/app-node'
import { createRoutine, type Routine } from './model.js'
import { applyRoutineOperations } from './operations.js'
import { createFileRoutineStore, createRoutineStore } from './store.js'

let dir: string | undefined
afterEach(async () => { if (dir) await rm(dir, { recursive: true, force: true }); dir = undefined })

function reminder(): Routine {
  const built = applyRoutineOperations(createRoutine({ id: 'r1', name: 'Morning note' }), [
    { op: 'add_step', id: 'tell', step: { type: 'notify', message: 'water the plants', inputs: [] } },
  ])
  if (!built.ok) throw new Error(JSON.stringify(built.reasons))
  return { ...built.routine, on: true, allowance: { recipients: ['sam@example.com'], revision: built.routine.revision } }
}

const stores = {
  memory: async () => createRoutineStore({ routines: new InMemoryAdapter(), runs: new InMemoryAdapter() }),
  file: async () => {
    dir = await mkdtemp(join(tmpdir(), 'routines-'))
    const files = nodeFsBackend({ privateRoots: [dir] }) as LockFiles
    return createFileRoutineStore({ files, dir, owner: { pid: process.pid }, isAlive: nodeProcessAlive }).store
  },
}

describe.each(Object.keys(stores) as (keyof typeof stores)[])('routine store (%s)', (name) => {
  it('imports a routine off and without an allowance', async () => {
    const store = await stores[name]()
    await store.update('r1', () => reminder())
    const [added] = (await store.importItems(await store.exportItems())).added
    // a name of its own, so the two can be told apart
    expect(added).toMatchObject({ on: false, name: 'Morning note 2' })
    expect(added!.id).not.toBe('r1')
    expect(added!.allowance).toBeUndefined()
  })

  it('stores a routine that fails the checks as off', async () => {
    const store = await stores[name]()
    expect((await store.update('r1', () => reminder()))!.on).toBe(true)
    expect((await store.update('r1', (r) => r && { ...r, steps: [] }))!.on).toBe(false)
  })
})

describe('routine files', () => {
  it('leaves a damaged routine alone and says so', async () => {
    const store = await stores.file()
    await store.update('r1', () => reminder())
    await writeFile(join(dir!, 'routines', 'r1.routine.json'), '{half')
    expect(await store.list()).toEqual({ items: [], damaged: ['r1'] })
    await expect(store.update('r1', () => reminder())).rejects.toThrow('damaged')
  })
})
