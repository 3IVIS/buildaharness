// Definitions a person keeps (items) and the records of their runs, over keyed record stores: changes one at a time,
// old runs dropped, items moved in and out as one file. Pure: storage, lock and clock come from the host.
import type { MemoryAdapter } from '../memory/adapter'
import { safeFileStem, type KeyedRecordStore, type KeyedRecordRead } from './keyed-record'
import type { FormatRead } from './versioned-format'

/** A keyed record store over a MemoryAdapter (memory, IndexedDB), answering as the file store does. */
export function createAdapterRecordStore<T>(adapter: MemoryAdapter, options: { validate?: (value: unknown) => boolean } = {}): KeyedRecordStore<T> {
  // Text, as in a file: a stored record is never the caller's own object.
  const parse = (raw: unknown): KeyedRecordRead<T> => {
    if (raw === undefined) return { status: 'missing' }
    try {
      const value: unknown = JSON.parse(raw as string)
      if (options.validate && !options.validate(value)) return { status: 'corrupt', reason: 'invalid' }
      return { status: 'ok', value: value as T }
    } catch (error) {
      return { status: 'corrupt', reason: 'unreadable', error }
    }
  }
  return {
    pathOf: safeFileStem,
    get: async (key) => parse(await adapter.get(safeFileStem(key))),
    put: (key, value) => adapter.set(safeFileStem(key), JSON.stringify(value)),
    remove: (key) => adapter.delete(safeFileStem(key)),
    async list() {
      // Every value contains the empty string, so this is every record.
      const all = await adapter.search('', Number.MAX_SAFE_INTEGER)
      return all.sort((a, b) => (a.key < b.key ? -1 : 1)).map((e) => ({ key: e.key, read: parse(e.value) }))
    },
  }
}

export interface RunRetention {
  maxRuns?: number
  maxAgeMs?: number
}

export interface RunStoreOptions<T, R> {
  items: KeyedRecordStore<T>
  runs: KeyedRecordStore<R>
  itemId: (item: T) => string
  runInfo: (run: R) => { id: string; itemId: string; startedAt: number; ended: boolean }
  /** Applied per item when a run is saved. A run that has not ended is never dropped. */
  retention?: RunRetention
  /** The lock between processes, e.g. `createFileLock(…).claim`. Without it only this process is guarded. */
  claim?: (name: string) => Promise<(() => void | Promise<void>) | null>
  /** How long to wait for that lock. Default 5 seconds. */
  waitMs?: number
  now?: () => number
  exchange: {
    /** Names the export file, so another kind of file is refused. */
    kind: string
    read: (raw: unknown) => FormatRead<T>
    /** Takes away whatever an imported item must not bring with it. */
    onImport: (item: T) => T
    withId: (item: T, id: string) => T
    newId: () => string
  }
}

export interface RunStore<T, R> {
  get(id: string): Promise<KeyedRecordRead<T>>
  /** `damaged` are the keys of records that cannot be read; they are left as they are. */
  list(): Promise<{ items: T[]; damaged: string[] }>
  /** Reads, changes and writes one item with nobody else in between. `undefined` from `change` writes nothing. A damaged item throws. */
  update(id: string, change: (current: T | undefined) => T | undefined): Promise<T | undefined>
  /** Removes the item and its runs. */
  remove(id: string): Promise<void>
  getRun(id: string): Promise<KeyedRecordRead<R>>
  saveRun(run: R): Promise<void>
  /** Newest first. */
  runsOf(itemId: string): Promise<R[]>
  /** All items, or those named, as the text of one file. Runs are not included. */
  exportItems(ids?: string[]): Promise<string>
  /** Adds the items of such a file. Nothing is overwritten: a taken id gets a new one. */
  importItems(text: string): Promise<{ added: T[]; refused: string[] }>
}

export const RUN_EXPORT_VERSION = 1

export function createRunStore<T, R>(options: RunStoreOptions<T, R>): RunStore<T, R> {
  const { items, runs, itemId, runInfo, retention = {}, claim, waitMs = 5_000, now = Date.now, exchange } = options
  let queue: Promise<unknown> = Promise.resolve()

  const locked = <V>(name: string, work: () => Promise<V>): Promise<V> => {
    const run = queue.then(async () => {
      if (!claim) return work()
      const until = Date.now() + waitMs
      let release = await claim(name)
      while (!release && Date.now() < until) {
        await new Promise((resolve) => setTimeout(resolve, 25))
        release = await claim(name)
      }
      if (!release) throw new Error('another process is changing this; try again')
      try {
        return await work()
      } finally {
        await release()
      }
    })
    queue = run.catch(() => {})
    return run
  }

  const runsOf = async (id: string): Promise<R[]> =>
    (await runs.list())
      .flatMap((e) => (e.read.status === 'ok' && runInfo(e.read.value).itemId === id ? [e.read.value] : []))
      .sort((a, b) => runInfo(b).startedAt - runInfo(a).startedAt)

  const prune = async (id: string): Promise<void> => {
    const { maxRuns, maxAgeMs } = retention
    if (maxRuns === undefined && maxAgeMs === undefined) return
    const all = await runsOf(id)
    for (const [index, run] of all.entries()) {
      const info = runInfo(run)
      const old = (maxRuns !== undefined && index >= maxRuns) || (maxAgeMs !== undefined && now() - info.startedAt > maxAgeMs)
      if (old && info.ended) await runs.remove(info.id)
    }
  }

  const list = async () => {
    const all = await items.list()
    return {
      items: all.flatMap((e) => (e.read.status === 'ok' ? [e.read.value] : [])),
      damaged: all.filter((e) => e.read.status === 'corrupt').map((e) => e.key),
    }
  }

  const update: RunStore<T, R>['update'] = (id, change) =>
    locked(`item_${id}`, async () => {
      const found = await items.get(id)
      if (found.status === 'corrupt') throw new Error('the stored record is damaged and is left as it is')
      const next = change(found.status === 'ok' ? found.value : undefined)
      if (next === undefined) return undefined
      if (itemId(next) !== id) throw new Error('an update cannot change the id')
      await items.put(id, next)
      return next
    })

  return {
    get: (id) => items.get(id),
    list,
    update,
    remove: (id) =>
      locked(`item_${id}`, async () => {
        for (const run of await runsOf(id)) await runs.remove(runInfo(run).id)
        await items.remove(id)
      }),
    getRun: (id) => runs.get(id),
    async saveRun(run) {
      const info = runInfo(run)
      await runs.put(info.id, run)
      if (info.ended) await prune(info.itemId)
    },
    runsOf,
    async exportItems(ids) {
      const wanted = (await list()).items.filter((item) => !ids || ids.includes(itemId(item)))
      return JSON.stringify({ kind: exchange.kind, formatVersion: RUN_EXPORT_VERSION, items: wanted }, null, 2)
    },
    async importItems(text) {
      let file: { kind?: unknown; formatVersion?: unknown; items?: unknown }
      try {
        file = JSON.parse(text) ?? {}
      } catch {
        return { added: [], refused: ['The file is not JSON.'] }
      }
      if (file.kind !== exchange.kind || file.formatVersion !== RUN_EXPORT_VERSION || !Array.isArray(file.items)) {
        return { added: [], refused: ['This is not an export this app can read.'] }
      }
      const added: T[] = []
      const refused: string[] = []
      for (const raw of file.items) {
        const read = exchange.read(raw)
        if (!read.ok) {
          refused.push(read.reason)
          continue
        }
        const item = exchange.onImport(read.value)
        let id = itemId(item)
        for (;;) {
          const stored = await update(id, (current) => (current === undefined ? exchange.withId(item, id) : undefined)).catch(() => undefined)
          if (stored !== undefined) {
            added.push(stored)
            break
          }
          // Taken or damaged: another id. Still free means the write itself failed.
          if ((await items.get(id)).status === 'missing') {
            refused.push('An item could not be saved.')
            break
          }
          id = exchange.newId()
        }
      }
      return { added, refused }
    },
  }
}
