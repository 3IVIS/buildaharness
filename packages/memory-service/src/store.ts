// The storage port of the memory service. It has the shape of the deleted Python `MemoryStore` protocol, whose rows are still what the database holds: lists and
// single-object states under contract keys, per owner, with "absent" (null) kept distinct from "empty" ([]), and one `transaction` that
// serialises the writers of an owner and makes everything inside it land together or not at all.
//
// A key names a LIST when it is the audit key or starts with `facts:`; every other key holds one STATE object (the off switch, the
// consolidation watermark). That is the rule the Python SQL store uses to pick a table, so a database written by either side reads in
// the other.
import { AsyncLocalStorage } from 'node:async_hooks'
import type { MemoryAdapter } from '@buildaharness/runtime'
import { STORE_KEYS } from './contract'

export type StoredRecord = Record<string, unknown>

export interface MemoryStore {
  /** The list under `key`, or null when it was never written (or was deleted). */
  getList(owner: string, key: string): Promise<StoredRecord[] | null>
  /** Replaces the whole list; order is kept; `[]` is stored (it is not "absent"). */
  setList(owner: string, key: string, items: StoredRecord[]): Promise<void>
  getState(owner: string, key: string): Promise<StoredRecord | null>
  setState(owner: string, key: string, value: StoredRecord): Promise<void>
  /** Makes `key` absent (a no-op if it already is). */
  delete(owner: string, key: string): Promise<void>
  /** One writer per owner at a time; all store calls made inside `task` commit together, or none do if it throws. Re-entrant: a nested call joins. */
  transaction<T>(owner: string, task: () => Promise<T>): Promise<T>
  /** Every key present for an owner, sorted. */
  keys(owner: string): Promise<string[]>
  close?(): Promise<void>
}

export function isListKey(key: string): boolean {
  return key === STORE_KEYS.audit || key.startsWith(STORE_KEYS.sessionPrefix)
}

/** One owner's memory as a `MemoryAdapter` (what the shared `KeyValueFactRepository` is built on). */
export function ownerAdapter(store: MemoryStore, owner: string): MemoryAdapter {
  return {
    async get(key) {
      return (isListKey(key) ? await store.getList(owner, key) : await store.getState(owner, key)) ?? undefined
    },
    async set(key, value) {
      if (isListKey(key)) {
        if (!Array.isArray(value)) throw new Error(`not a list: ${key}`)
        await store.setList(owner, key, value as StoredRecord[])
      } else {
        if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error(`not a state object: ${key}`)
        await store.setState(owner, key, value as StoredRecord)
      }
    },
    async delete(key) {
      await store.delete(owner, key)
    },
    async search() {
      return []
    },
  }
}

/** JSON round trip: what a store keeps is data (no undefined, no shared references), exactly what a database would hand back. */
export function plain<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

interface OwnerData {
  lists: Record<string, StoredRecord[]>
  state: Record<string, StoredRecord>
}

const emptyOwner = (): OwnerData => ({ lists: {}, state: {} })

/** Per-owner FIFO lock that forgets an owner once idle (no unbounded map). Re-entrancy is the caller's business. */
export class KeyedMutex {
  private readonly tails = new Map<string, Promise<unknown>>()

  async run<T>(key: string, task: () => Promise<T>): Promise<T> {
    const before = this.tails.get(key) ?? Promise.resolve()
    const mine = before.then(task, task)
    const tail = mine.catch(() => undefined)
    this.tails.set(key, tail)
    try {
      return await mine
    } finally {
      if (this.tails.get(key) === tail) this.tails.delete(key)
    }
  }
}

/** Shared behaviour of the in-process stores: data lives in a map per owner; a subclass may persist it. */
abstract class OwnerMapStore implements MemoryStore {
  private readonly owners = new Map<string, OwnerData>()
  private readonly mutex = new KeyedMutex()
  private readonly inTx = new AsyncLocalStorage<{ owner: string; dirty: boolean }>()

  /** Reads an owner's data the first time it is needed (a persisting store loads its file here). */
  protected abstract load(owner: string): Promise<OwnerData | undefined>
  /** Writes an owner's data (called after a change, or once at the end of a transaction). */
  protected abstract persist(owner: string, data: OwnerData): Promise<void>

  private async data(owner: string): Promise<OwnerData> {
    let d = this.owners.get(owner)
    if (!d) {
      d = (await this.load(owner)) ?? emptyOwner()
      this.owners.set(owner, d)
    }
    return d
  }

  private async changed(owner: string, d: OwnerData): Promise<void> {
    const tx = this.inTx.getStore()
    if (tx && tx.owner === owner) tx.dirty = true
    else await this.persist(owner, d)
  }

  async getList(owner: string, key: string): Promise<StoredRecord[] | null> {
    const l = (await this.data(owner)).lists[key]
    return l === undefined ? null : plain(l)
  }

  async setList(owner: string, key: string, items: StoredRecord[]): Promise<void> {
    const d = await this.data(owner)
    d.lists[key] = plain(items)
    await this.changed(owner, d)
  }

  async getState(owner: string, key: string): Promise<StoredRecord | null> {
    const s = (await this.data(owner)).state[key]
    return s === undefined ? null : plain(s)
  }

  async setState(owner: string, key: string, value: StoredRecord): Promise<void> {
    const d = await this.data(owner)
    d.state[key] = plain(value)
    await this.changed(owner, d)
  }

  async delete(owner: string, key: string): Promise<void> {
    const d = await this.data(owner)
    delete d.lists[key]
    delete d.state[key]
    await this.changed(owner, d)
  }

  async keys(owner: string): Promise<string[]> {
    const d = await this.data(owner)
    return [...Object.keys(d.lists), ...Object.keys(d.state)].sort()
  }

  async transaction<T>(owner: string, task: () => Promise<T>): Promise<T> {
    if (this.inTx.getStore()?.owner === owner) return task()
    return this.mutex.run(owner, async () => {
      const d = await this.data(owner)
      const snapshot = plain(d)
      const tx = { owner, dirty: false }
      try {
        const result = await this.inTx.run(tx, task)
        if (tx.dirty) await this.persist(owner, d)
        return result
      } catch (err) {
        // Roll back: put the snapshot's contents back into the live object.
        d.lists = snapshot.lists
        d.state = snapshot.state
        throw err
      }
    })
  }
}

/** Everything in process memory: for tests, local runs and as the reference implementation. */
export class InMemoryMemoryStore extends OwnerMapStore {
  protected async load(): Promise<OwnerData | undefined> {
    return undefined
  }
  protected async persist(): Promise<void> {}
}

export type { OwnerData }
export { OwnerMapStore }
