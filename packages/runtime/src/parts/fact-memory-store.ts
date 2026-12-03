// Where fact-memory lists are kept and how several of them change together: a repository seam (whole lists under keys), one
// implementation over a key-value `MemoryAdapter` (the layout an app already has on disk does not change), a transaction that lands
// every list an operation touched with one `apply()`, and the one-writer-at-a-time lock every read-modify-write of those lists takes.
// A SQLite or Dexie repository is done when it passes the app's repository contract suite. No fact type, no clock, no ids.
import type { MemoryAdapter } from '../memory/adapter'

/** One list to replace. `value: null` removes the list (distinct from an empty list, so an undo can restore "absent"). A key that holds one record rather than a list (consolidation state) may be changed in the same commit. */
export interface FactChange {
  key: string
  value: unknown[] | object | null
}

/** Thrown by `apply()` when `expectedVersion` is not the repository's current version. */
export class VersionConflictError extends Error {
  constructor(readonly expected: number, readonly actual: number) {
    super(`fact repository version conflict: expected ${expected}, found ${actual}`)
    this.name = 'VersionConflictError'
  }
}

export interface FactQuery<T> {
  /** Keep only rows for which this returns true (status, tier, attribute key and project are all row predicates). */
  where?: (row: T) => boolean
}

export interface FactRepository {
  /** Monotonic counter, bumped by every successful `apply`/`put`/`remove`/`appendEvents`. */
  version(): number
  /** The whole list stored under `key`, `[]` when absent. */
  list<T>(key: string, query?: FactQuery<T>): Promise<T[]>
  /** The first row under `key` whose id (from `idOf`) equals `id`. */
  get<T>(key: string, id: string, idOf: (row: T) => string): Promise<T | undefined>
  /** Replace several lists as one commit: all land or none do. Throws `VersionConflictError` if `expectedVersion` is stale. */
  apply(changes: FactChange[], expectedVersion?: number): Promise<number>
  /** Single-list shorthands for `apply`. */
  put(key: string, value: unknown[]): Promise<void>
  remove(key: string): Promise<void>
  /** Append to an ordered event list in one step, then let `trim` bound it. Order of appends is preserved. */
  appendEvents<T>(key: string, events: T[], trim?: (all: T[]) => T[]): Promise<T[]>
}

/** Each list lives under its own `MemoryAdapter` key. The version is per instance (one process). */
export class KeyValueFactRepository implements FactRepository {
  private ver = 0
  constructor(private readonly store: MemoryAdapter) {}

  version(): number {
    return this.ver
  }

  async list<T>(key: string, query?: FactQuery<T>): Promise<T[]> {
    const rows = ((await this.store.get(key)) as T[] | undefined) ?? []
    return query?.where ? rows.filter(query.where) : rows
  }

  async get<T>(key: string, id: string, idOf: (row: T) => string): Promise<T | undefined> {
    return (await this.list<T>(key)).find((r) => idOf(r) === id)
  }

  async apply(changes: FactChange[], expectedVersion?: number): Promise<number> {
    if (expectedVersion !== undefined && expectedVersion !== this.ver) throw new VersionConflictError(expectedVersion, this.ver)
    const before = new Map<string, unknown>()
    for (const c of changes) if (!before.has(c.key)) before.set(c.key, await this.store.get(c.key))
    const attempted: string[] = []
    try {
      for (const c of changes) {
        // Recorded before the write: a store can fail after it has already changed (part of) the value.
        attempted.push(c.key)
        if (c.value === null) await this.store.delete(c.key)
        else await this.store.set(c.key, c.value)
      }
    } catch (err) {
      for (const key of attempted.reverse()) {
        const prior = before.get(key)
        // One key that cannot be restored must not stop the others being restored, nor hide the original error.
        try {
          if (prior === undefined) await this.store.delete(key)
          else await this.store.set(key, prior)
        } catch { /* the store is failing; nothing more to do for this key */ }
      }
      throw err
    }
    return ++this.ver
  }

  async put(key: string, value: unknown[]): Promise<void> {
    await this.apply([{ key, value }])
  }

  async remove(key: string): Promise<void> {
    await this.apply([{ key, value: null }])
  }

  async appendEvents<T>(key: string, events: T[], trim: (all: T[]) => T[] = (all) => all): Promise<T[]> {
    const next = trim([...(await this.list<T>(key)), ...events])
    await this.apply([{ key, value: next }])
    return next
  }
}

/**
 * Buffers one operation's writes and lands them with a single `apply()`, so an operation that touches several lists
 * either happens or does not. Reads see the operation's own pending writes. Nothing reaches the store before `commit()`.
 * Not by itself safe against concurrent writers: hold the write lock (`createWriteLock`) for the transaction's whole life.
 */
export class FactTransaction {
  private readonly staged = new Map<string, FactChange['value']>()
  constructor(private readonly base: FactRepository) {}

  async list<T>(key: string): Promise<T[]> {
    if (!this.staged.has(key)) return this.base.list<T>(key)
    return (this.staged.get(key) as T[] | null) ?? []
  }

  put(key: string, value: unknown[] | object): void {
    this.staged.set(key, value)
  }

  remove(key: string): void {
    this.staged.set(key, null)
  }

  /**
   * `apply()` rolls back a failed write, but a process that dies mid-commit cannot. So the order is chosen to lose
   * nothing in that case: `firstKeys` (the audit log, which holds pre-images), then lists that gain entries, then
   * lists that give them up. A crash can then leave a fact in two places rather than in none.
   */
  async commit(firstKeys: readonly string[] = []): Promise<void> {
    const size = (v: unknown): number => (Array.isArray(v) ? v.length : 0)
    const ranked: { change: FactChange; rank: number }[] = []
    for (const [key, value] of this.staged) {
      const rank = firstKeys.includes(key) ? Number.MAX_SAFE_INTEGER : size(value) - size(await this.base.list(key))
      ranked.push({ change: { key, value }, rank })
    }
    if (ranked.length === 0) return
    await this.base.apply(ranked.sort((a, b) => b.rank - a.rank).map((r) => r.change))
    this.staged.clear()
  }
}

/** The part of the Web Locks API used here; typed structurally so this module needs no DOM types. */
interface LockManagerLike {
  request<T>(name: string, callback: () => Promise<T>): Promise<T>
}

/**
 * One writer at a time. Every memory change is a read-modify-write of one or more whole lists, so two that overlap would each start
 * from the same snapshot and the later one would silently drop the earlier one. The returned function runs a task after every earlier
 * task of the SAME lock has finished (every holder in this JavaScript context, also two services over one store) and, where the Web
 * Locks API exists (browser tabs and webview windows of one origin, in a secure context), across contexts sharing the lock `name`.
 * It does not cover two processes sharing a directory of files, which needs a lock the storage layer provides. Not reentrant.
 */
export function createWriteLock(name: string): <T>(task: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve()
  return <T>(task: () => Promise<T>): Promise<T> => {
    const locked = (): Promise<T> => {
      const locks = (globalThis as { navigator?: { locks?: LockManagerLike } }).navigator?.locks
      return locks ? locks.request(name, task) : task()
    }
    const run = tail.then(locked, locked)
    tail = run.catch(() => undefined)
    return run
  }
}
