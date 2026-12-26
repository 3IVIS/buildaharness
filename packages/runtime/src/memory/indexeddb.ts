import Dexie, { type Table } from 'dexie'
import type { MemoryAdapter, MemoryResult } from './adapter'
import { requestPersistentStorage } from '../storage-persistence'
import { applyMode, scoreEntries } from './scoring'

interface MemoryRow {
  key: string
  value: unknown
}

class MemoryDB extends Dexie {
  entries!: Table<MemoryRow, string>

  constructor(namespace: string) {
    super(`buildaharness-memory-${namespace}`)
    this.version(1).stores({ entries: 'key' })
    // No-op passthrough bump (Dexie's own versioning covers table/index structure, which
    // hasn't changed — `value` is an opaque payload Dexie never inspects). Establishes the
    // upgrade-chain pattern: a future structural change adds a real `.version(3)` with an
    // `.upgrade()` transform here, rather than inventing the chain from scratch under
    // pressure. Per-payload-shape versioning (e.g. a durable fact's own schemaVersion field)
    // is a separate, finer-grained concern than this table-level version number.
    this.version(2).stores({ entries: 'key' })
  }
}

// Module-level fallback store — shared across instances with the same namespace
// so two adapters in the same non-IDB environment (e.g. Node tests) can share state.
export const _fallbackStores: Map<string, Map<string, unknown>> = new Map()

function _isIDBAvailable(): boolean {
  return typeof indexedDB !== 'undefined'
}

function getFallbackStore(namespace: string): Map<string, unknown> {
  if (!_fallbackStores.has(namespace)) {
    _fallbackStores.set(namespace, new Map())
  }
  return _fallbackStores.get(namespace)!
}

/**
 * A write that did not happen, in words a person can act on. A browser says only "QuotaExceededError" (which Dexie may wrap). The name
 * is kept, so a caller that tells the cases apart still can.
 */
function writeFailure(error: unknown): Error {
  const e = error as { name?: string; inner?: { name?: string } } | null
  if (e?.name !== 'QuotaExceededError' && e?.inner?.name !== 'QuotaExceededError') return error instanceof Error ? error : new Error(String(error))
  const plain = new Error('This browser has no room left to save. Free some space on this device, or delete what you no longer need, then try again', { cause: error })
  plain.name = 'QuotaExceededError'
  return plain
}

export interface IndexedDBAdapterOptions {
  namespace?: string
}

/**
 * Browser-persistent MemoryAdapter backed by IndexedDB via Dexie. Falls back to an
 * in-memory Map (shared by namespace) in environments without IndexedDB, e.g. Node tests.
 */
export class IndexedDBAdapter implements MemoryAdapter {
  private idbAvailable: boolean
  private db: MemoryDB | undefined
  private fallback: Map<string, unknown> | undefined

  constructor(opts: IndexedDBAdapterOptions = {}) {
    const { namespace = 'default' } = opts
    this.idbAvailable = _isIDBAvailable()
    if (this.idbAvailable) {
      this.db = new MemoryDB(namespace)
      void requestPersistentStorage()
    } else {
      console.warn(
        `IndexedDBAdapter: IndexedDB not available (namespace="${namespace}"); falling back to in-memory store`,
      )
      this.fallback = getFallbackStore(namespace)
    }
  }

  async get(key: string): Promise<unknown> {
    if (this.db) {
      const row = await this.db.entries.get(key)
      return row?.value
    }
    return this.fallback!.get(key)
  }

  async set(key: string, value: unknown, mode = 'upsert'): Promise<void> {
    if (this.db) {
      const db = this.db
      // One transaction: an append is read-modify-write, and two overlapping calls (or two tabs)
      // would otherwise each read the same array and one append would be lost.
      try {
        await db.transaction('rw', db.entries, async () => {
          const existing = await db.entries.get(key)
          await db.entries.put({ key, value: applyMode(existing?.value, value, mode) })
        })
      } catch (e) {
        throw writeFailure(e)
      }
      return
    }
    this.fallback!.set(key, applyMode(this.fallback!.get(key), value, mode))
  }

  async search(query: string, topK = 5, minScore = 0.0): Promise<MemoryResult[]> {
    if (this.db) {
      const rows = await this.db.entries.toArray()
      return scoreEntries(rows.map(r => [r.key, r.value] as [string, unknown]), query, topK, minScore)
    }
    return scoreEntries(this.fallback!.entries(), query, topK, minScore)
  }

  async delete(key: string): Promise<void> {
    if (this.db) {
      await this.db.entries.delete(key)
      return
    }
    this.fallback!.delete(key)
  }

  async clear(): Promise<void> {
    if (this.db) {
      await this.db.entries.clear()
      return
    }
    this.fallback!.clear()
  }
}
