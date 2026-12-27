import Dexie, { type Table } from 'dexie'
import { InMemoryExperienceStore, type ExperienceStoreData } from '@buildaharness/harness'
import { requestPersistentStorage } from '../storage-persistence'
import { SnapshotExperienceStore } from './snapshot-experience-store'

interface SnapshotRow {
  id: 'snapshot'
  data: ExperienceStoreData
}

class ExperienceDB extends Dexie {
  snapshots!: Table<SnapshotRow, string>

  constructor(namespace: string) {
    super(`buildaharness-experience-${namespace}`)
    this.version(1).stores({ snapshots: 'id' })
    // No-op passthrough bump — see MemoryDB's constructor (packages/runtime/src/memory/
    // indexeddb.ts) for why this is a table-level version, distinct from ExperienceStoreData's
    // own `schemaVersion` field (which InMemoryExperienceStore.fromJSON already handles
    // defensively, including a snapshot newer than this build understands).
    this.version(2).stores({ snapshots: 'id' })
  }
}

export interface DexieExperienceStoreOptions {
  namespace?: string
}

/**
 * Browser-persistent ExperienceStore, so cross-run learning (strategy weights,
 * decompositions, verification plans, recovery sequences) survives a page
 * reload instead of resetting every session like InMemoryExperienceStore.
 *
 * Reads and writes never touch Dexie directly (see SnapshotExperienceStore): a full
 * snapshot is persisted to Dexie in the background after every mutation.
 *
 * Storage-taxonomy note (personal-assistant's Phase 5b): this is the Experience tier ("what
 * worked before"), distinct from Knowledge (a UserFact belief) or State (a Plan's current
 * status) — see packages/aielia/README.md's "Memory, Knowledge, and the other four"
 * section for the full six-tier map this store fits into.
 */
export class DexieExperienceStore extends SnapshotExperienceStore {
  private constructor(inner: InMemoryExperienceStore, private readonly db: ExperienceDB) {
    super(inner)
  }

  /** Async factory — loads any prior snapshot before the store is usable. */
  static async create(opts: DexieExperienceStoreOptions = {}): Promise<DexieExperienceStore> {
    const namespace = opts.namespace ?? 'default'
    const db = new ExperienceDB(namespace)
    void requestPersistentStorage()
    const row = await db.snapshots.get('snapshot')
    const inner = row ? InMemoryExperienceStore.fromJSON(row.data) : new InMemoryExperienceStore()
    return new DexieExperienceStore(inner, db)
  }

  protected persist(): void {
    void this.db.snapshots.put({ id: 'snapshot', data: this.inner.toJSON() }).catch(() => {})
  }
}
