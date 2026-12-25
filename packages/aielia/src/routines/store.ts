// Where routines and their run records are kept: the shared run_store part with this app's formats. One interface for the
// files the desktop app and the command line share, IndexedDB on the web and memory in tests. Pure: the files come in as a port.
import { createAdapterRecordStore, createFileLock, createKeyedRecordStore, createRunStore } from '@buildaharness/runtime'
import type { FileLock, KeyedRecordStore, LockFiles, LockOwner, MemoryAdapter, RunStore, RunStoreOptions } from '@buildaharness/runtime'
import { routineProblems } from './checks.js'
import { readRoutine, readRoutineRun } from './model.js'
import type { Routine, RoutineRun } from './model.js'

export type RoutineStore = RunStore<Routine, RoutineRun>

/** Q5: run records are kept for 90 days, at most 200 per routine. */
export const ROUTINE_RUN_RETENTION = { maxRuns: 200, maxAgeMs: 90 * 24 * 3_600_000 }

const ENDED: ReadonlySet<RoutineRun['state']> = new Set(['done', 'stopped', 'failed', 'skipped', 'missed'])

/** A routine that no longer passes the checks is stored switched off, however it was changed. */
const checked = (routine: Routine): Routine => (routine.on && routineProblems(routine).length > 0 ? { ...routine, on: false } : routine)

type Ports = Pick<RunStoreOptions<Routine, RoutineRun>, 'claim' | 'now'> & { newId?: () => string }

function build(items: KeyedRecordStore<Routine>, runs: KeyedRecordStore<RoutineRun>, ports: Ports): RoutineStore {
  const { newId = () => crypto.randomUUID(), ...rest } = ports
  const store = createRunStore<Routine, RoutineRun>({
    items,
    runs,
    itemId: (routine) => routine.id,
    runInfo: (run) => ({ id: run.id, itemId: run.routineId, startedAt: run.startedAt, ended: ENDED.has(run.state) }),
    retention: ROUTINE_RUN_RETENTION,
    exchange: {
      kind: 'aielia-routines',
      read: readRoutine,
      // Imported: off, and nobody may be sent to without asking.
      onImport: ({ allowance: _allowance, ...routine }) => ({ ...routine, on: false }),
      withId: (routine, id) => ({ ...routine, id }),
      newId,
    },
    ...rest,
  })
  const update: RoutineStore['update'] = (id, change) => store.update(id, (current) => { const next = change(current); return next && checked(next) })
  return {
    ...store,
    update,
    // two routines of one name could not be told apart, on a screen or on the command line
    async importItems(text) {
      const taken = new Set((await store.list()).items.map((r) => r.name))
      const { added, refused } = await store.importItems(text)
      const named: Routine[] = []
      for (const routine of added) {
        const name = freeRoutineName(routine.name, taken)
        taken.add(name)
        named.push(name === routine.name ? routine : (await update(routine.id, (current) => current && { ...current, name }))!)
      }
      return { added: named, refused }
    },
  }
}

/** `base`, or `base 2`, `base 3`… : the first that no routine has. */
export function freeRoutineName(base: string, taken: ReadonlySet<string>): string {
  let name = base
  for (let n = 2; taken.has(name); n++) name = `${base} ${n}`
  return name
}

const fitsRoutine = (value: unknown): boolean => readRoutine(value).ok
const fitsRun = (value: unknown): boolean => readRoutineRun(value).ok

export interface FileRoutineStore {
  store: RoutineStore
  /** Shared with the runner: one active runner per computer, one resumer per run. */
  lock: FileLock
}

/** The store under `<dir>/routines` and `<dir>/runs`, locked through `<dir>/locks`. */
export function createFileRoutineStore(options: { files: LockFiles; dir: string; owner?: LockOwner; isAlive?: (owner: LockOwner) => boolean } & Omit<Ports, 'claim'>): FileRoutineStore {
  const { files, dir, owner, isAlive, ...ports } = options
  const lock = createFileLock({ files, dir: `${dir}/locks`, ...(owner && { owner }), ...(isAlive && { isAlive }) })
  const items = createKeyedRecordStore<Routine>({ backend: files, dir: `${dir}/routines`, suffix: '.routine.json', validate: fitsRoutine })
  const runs = createKeyedRecordStore<RoutineRun>({ backend: files, dir: `${dir}/runs`, suffix: '.run.json', validate: fitsRun })
  return { store: build(items, runs, { ...ports, claim: lock.claim }), lock }
}

/** The store over two adapters (IndexedDB on the web, memory in tests), each used for nothing else. */
export function createRoutineStore(adapters: { routines: MemoryAdapter; runs: MemoryAdapter }, ports: Ports = {}): RoutineStore {
  return build(
    createAdapterRecordStore<Routine>(adapters.routines, { validate: fitsRoutine }),
    createAdapterRecordStore<RoutineRun>(adapters.runs, { validate: fitsRun }),
    ports,
  )
}
