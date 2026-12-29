// A change log kept as one JSON file per record, `<dir>/<actionId>.json`, newest `retain` kept. The record can be written in
// another shape through `encode`/`decode`; see `chatUndoCodec` for Chat's `.undo-log/` shape.
import type { FsBackend } from '../memory/fs-backend'
import type { ChangeLogStore, LogRecord } from './change-log'

const ID = /^[A-Za-z0-9_-]+$/
const queues = new WeakMap<FsBackend, Promise<unknown>>()
const STATUSES = ['applying', 'applied', 'partial', 'undone', 'partly_undone']

export interface FileLogOptions {
  retain: number
  /** Reads a stored value as a record. Default: the shared shape. Undefined: not a record (skipped). */
  decode?(raw: unknown): LogRecord<any> | undefined
  /** The JSON value written for a record. Default: the record itself. */
  encode?(r: LogRecord<any>): unknown
}

const isRecord = (x: unknown): x is LogRecord<any> => {
  const r = x as LogRecord<unknown> | null
  return typeof r === 'object' && r !== null && typeof r.actionId === 'string' && typeof r.kind === 'string' && typeof r.at === 'string'
    && STATUSES.includes(r.status) && Array.isArray(r.entries) && Array.isArray(r.notUndoable)
}

export function fileLogStore(fs: FsBackend, dir: string, opts: FileLogOptions): ChangeLogStore {
  const retain = Math.max(1, Math.floor(opts.retain))
  const path = (id: string): string => {
    if (!ID.test(id)) throw new Error(`Invalid change log id "${id}"`)
    return `${dir}/${id}.json`
  }
  const parse = (raw: string): LogRecord<any> | undefined => {
    try {
      const v = JSON.parse(raw) as unknown
      const r = opts.decode ? opts.decode(v) : v
      return isRecord(r) ? r : undefined
    } catch {
      return undefined
    }
  }
  async function get(id: string): Promise<LogRecord<any> | undefined> {
    if (!ID.test(id)) return undefined
    const raw = await fs.readTextFile(path(id))
    const r = raw === undefined ? undefined : parse(raw)
    return r && r.actionId === id ? r : undefined
  }
  async function all(): Promise<LogRecord<any>[]> {
    const names = await fs.readDir(dir).catch(() => [] as string[])
    const out: LogRecord<any>[] = []
    for (const name of names) {
      const m = /^([A-Za-z0-9_-]+)\.json$/.exec(name)
      if (!m) continue
      // One entry that cannot be read (a folder, a pipe, no permission) must not take the rest, or the program's start, with it.
      const r = await get(m[1]!).catch(() => undefined)
      if (r) out.push(r)
    }
    return out.sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0) || a.at.localeCompare(b.at)) // oldest first
  }
  function locked<T>(work: () => Promise<T>): Promise<T> {
    const run = (queues.get(fs) ?? Promise.resolve()).then(work)
    queues.set(fs, run.then(() => undefined, () => undefined))
    return run
  }
  return {
    get,
    put: (record) => locked(async () => {
      await fs.mkdir(dir)
      await fs.writeTextFile(path(record.actionId), JSON.stringify(opts.encode ? opts.encode(record) : record))
      // A record holds earlier content of files that may have been private: owner only, where the backend can say so.
      await fs.chmod?.(path(record.actionId), 0o600).catch(() => undefined)
      // Pruning is tidying: it must not stop the change that is about to happen.
      try {
        let left = (await all()).length
        for (const r of await all()) {
          if (left <= retain) break
          if (r.status === 'applying' || r.actionId === record.actionId) continue
          await fs.removeFile(path(r.actionId))
          left--
        }
      } catch { /* tried again at the next put */ }
    }),
    list: all,
    remove: (id) => locked(async () => { if (ID.test(id)) await fs.removeFile(path(id)) }),
  }
}
