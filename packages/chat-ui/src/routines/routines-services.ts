import { createRoutineStore, type RoutineStore } from '@buildaharness/aielia'
import { IndexedDBAdapter, type MemoryAdapter } from '@buildaharness/runtime'

/** What the Routines screen needs from the outside. Nothing here runs a routine: a closed tab cannot. */
export interface RoutinesServices {
  store: RoutineStore
  /** Turns a routine on or off; a host with a runner also starts or drops its schedule. */
  setOn(id: string, on: boolean): Promise<void>
  /** Removes every routine and run record this screen keeps. */
  deleteAllData(): Promise<void>
}

export function createRoutinesServices(adapters: { routines: MemoryAdapter; runs: MemoryAdapter }): RoutinesServices {
  const store = createRoutineStore(adapters)
  return {
    store,
    async setOn(id, on) {
      await store.update(id, (current) => current && { ...current, on })
    },
    async deleteAllData() {
      for (const adapter of [adapters.routines, adapters.runs]) {
        if (adapter.clear) await adapter.clear()
        else for (const r of (await store.list()).items) await store.remove(r.id)
      }
    },
  }
}

export const webRoutinesServices = (): RoutinesServices =>
  createRoutinesServices({ routines: new IndexedDBAdapter({ namespace: 'aielia-routines' }), runs: new IndexedDBAdapter({ namespace: 'aielia-routine-runs' }) })
