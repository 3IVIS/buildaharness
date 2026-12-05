// Pending actions as files: `<dir>/<id>.json`, renamed to `<id>.claimed` while one caller applies it.
import type { FsBackend } from '../memory/fs-backend'
import type { Pending, PendingStore } from './approval'

const ID = /^[A-Za-z0-9_-]+$/
const queues = new WeakMap<FsBackend, Promise<unknown>>()
const heldClaims = new WeakMap<FsBackend, Set<string>>()

export interface FileStoreOptions {
  /** Reads a record written in another shape (an older app, a helper process). Undefined: not a record. */
  decode?(raw: unknown): Pending | undefined
  /**
   * The JSON value written for a record (default: the record without `claimed`). With `decode`, a store can write the shape an
   * older app or helper process already reads, byte for byte; see `chatPendingCodec`.
   */
  encode?(p: Pending): unknown
  /**
   * How a claim is held. `rename` (default): the record is renamed to `<id>.claimed`, which one caller wins across processes.
   * `in_place`: the record stays `<id>.json` and the claim is held in this process only (for a folder whose other readers know
   * no `.claimed` files). Two processes can then both claim a record; a restart forgets the claim, so nothing is ever stuck.
   */
  claim?: 'rename' | 'in_place'
}

const isPending = (x: unknown): x is Pending => {
  const r = x as Pending | null
  return typeof r === 'object' && r !== null && typeof r.id === 'string' && typeof r.kind === 'string' && typeof r.stagedAt === 'string' && 'payload' in r
}

/**
 * Claiming is a rename, so one caller wins across processes. A backend without `rename` falls back to an in-process lock:
 * then two processes sharing the folder can both claim the same record.
 */
export function fileStore(fs: FsBackend, dir: string, opts: FileStoreOptions = {}): PendingStore {
  if (opts.claim === 'in_place') return inPlaceStore(fs, dir, opts)
  const file = (id: string, suffix: 'json' | 'claimed' | 'tmp'): string => {
    if (!ID.test(id)) throw new Error(`Invalid pending action id "${id}"`)
    return `${dir}/${id}.${suffix}`
  }

  async function read(id: string, suffix: 'json' | 'claimed'): Promise<Pending | undefined> {
    const raw = await fs.readTextFile(file(id, suffix))
    if (raw === undefined) return undefined
    let record: unknown
    try {
      const parsed = JSON.parse(raw) as unknown
      record = isPending(parsed) ? parsed : opts.decode?.(parsed)
    } catch {
      return undefined
    }
    // A record under another name than its own id is not trusted.
    if (!isPending(record) || record.id !== id) return undefined
    const { claimed: _claimed, ...rest } = record
    return rest
  }

  const claimExists = async (id: string): Promise<boolean> => (await fs.readTextFile(file(id, 'claimed'))) !== undefined

  async function get(id: string): Promise<Pending | undefined> {
    if (!ID.test(id)) return undefined
    if (await claimExists(id)) {
      const record = await read(id, 'claimed')
      return record && { ...record, claimed: true }
    }
    return read(id, 'json')
  }

  function locked<T>(work: () => Promise<T>): Promise<T> {
    if (fs.rename) return work()
    const run = (queues.get(fs) ?? Promise.resolve()).then(work)
    queues.set(fs, run.then(() => undefined, () => undefined))
    return run
  }

  const encode = (p: Pending): string => {
    const { claimed: _claimed, ...record } = p
    return JSON.stringify(opts.encode ? opts.encode(record) : record)
  }

  return {
    get,
    async put(p) {
      await fs.mkdir(dir)
      if (!fs.rename) return fs.writeTextFile(file(p.id, 'json'), encode(p))
      await fs.writeTextFile(file(p.id, 'tmp'), encode(p))
      await fs.rename(file(p.id, 'tmp'), file(p.id, 'json'))
    },
    async list() {
      const names = await fs.readDir(dir).catch(() => [] as string[])
      const ids = new Set<string>()
      for (const name of names) {
        const match = /^([A-Za-z0-9_-]+)\.(json|claimed)$/.exec(name)
        if (match) ids.add(match[1]!)
      }
      const records = await Promise.all([...ids].map(get))
      return records.filter((r): r is Pending => r !== undefined)
    },
    claim(id) {
      return locked(async () => {
        if (!ID.test(id) || (await claimExists(id))) return undefined
        const record = await read(id, 'json')
        if (!record) return undefined
        if (!fs.rename) {
          await fs.writeTextFile(file(id, 'claimed'), encode(record))
          await fs.removeFile(file(id, 'json'))
          return record
        }
        try {
          await fs.rename(file(id, 'json'), file(id, 'claimed'))
        } catch (e) {
          if ((await fs.readTextFile(file(id, 'json'))) !== undefined) throw e
          return undefined // someone else renamed it first
        }
        // Read again: what is applied must be what was claimed.
        const claimed = await read(id, 'claimed')
        if (!claimed) await fs.rename(file(id, 'claimed'), file(id, 'json'))
        return claimed
      })
    },
    release(p) {
      return locked(async () => {
        if (!fs.rename) {
          await fs.writeTextFile(file(p.id, 'json'), encode(p))
          await fs.removeFile(file(p.id, 'claimed'))
          return
        }
        // Written while still claimed, then made visible in one step.
        await fs.writeTextFile(file(p.id, 'claimed'), encode(p))
        await fs.rename(file(p.id, 'claimed'), file(p.id, 'json'))
      })
    },
    remove(id) {
      return locked(async () => {
        await fs.removeFile(file(id, 'json'))
        await fs.removeFile(file(id, 'claimed'))
      })
    },
  }
}

/** The `claim: 'in_place'` store: only `<id>.json` files exist; claims live in this process. */
function inPlaceStore(fs: FsBackend, dir: string, opts: FileStoreOptions): PendingStore {
  const path = (id: string): string => {
    if (!ID.test(id)) throw new Error(`Invalid pending action id "${id}"`)
    return `${dir}/${id}.json`
  }
  const held = (): Set<string> => {
    let set = heldClaims.get(fs)
    if (!set) heldClaims.set(fs, (set = new Set()))
    return set
  }
  const key = (id: string): string => `${dir}/${id}`
  const encode = (p: Pending): string => {
    const { claimed: _claimed, ...record } = p
    return JSON.stringify(opts.encode ? opts.encode(record) : record)
  }
  async function read(id: string): Promise<Pending | undefined> {
    if (!ID.test(id)) return undefined
    const raw = await fs.readTextFile(path(id))
    if (raw === undefined) return undefined
    let record: unknown
    try {
      const parsed = JSON.parse(raw) as unknown
      record = isPending(parsed) ? parsed : opts.decode?.(parsed)
    } catch {
      return undefined
    }
    if (!isPending(record) || record.id !== id) return undefined
    const { claimed: _claimed, ...rest } = record
    return held().has(key(id)) ? { ...rest, claimed: true } : rest
  }
  function locked<T>(work: () => Promise<T>): Promise<T> {
    const run = (queues.get(fs) ?? Promise.resolve()).then(work)
    queues.set(fs, run.then(() => undefined, () => undefined))
    return run
  }
  return {
    get: read,
    async put(p) {
      await fs.mkdir(dir)
      await fs.writeTextFile(path(p.id), encode(p))
    },
    async list() {
      const names = await fs.readDir(dir).catch(() => [] as string[])
      const ids = names.map((n) => /^([A-Za-z0-9_-]+)\.json$/.exec(n)?.[1]).filter((x): x is string => x !== undefined)
      const records = await Promise.all(ids.map(read))
      return records.filter((r): r is Pending => r !== undefined)
    },
    claim(id) {
      return locked(async () => {
        if (!ID.test(id) || held().has(key(id))) return undefined
        const record = await read(id)
        if (!record) return undefined
        held().add(key(id))
        return record
      })
    },
    release(p) {
      return locked(async () => {
        await fs.writeTextFile(path(p.id), encode(p))
        held().delete(key(p.id))
      })
    },
    remove(id) {
      return locked(async () => {
        await fs.removeFile(path(id))
        held().delete(key(id))
      })
    },
  }
}
