// A named lock between processes that share a folder: a lock file made exclusively, refreshed while held, and taken over
// when its holder is gone. Pure: files, the clock and the liveness check come from the host.
import type { FsBackend } from '../memory/fs-backend'
import { atomicWriteText, safeFileStem } from './keyed-record'

/** A backend that can make a file only if it is not there yet. */
export type LockFiles = FsBackend & Required<Pick<FsBackend, 'createTextFile'>>

export interface LockOwner {
  pid?: number
}

export interface FileLockOptions {
  files: LockFiles
  dir: string
  /** Written into the lock, e.g. the process id. */
  owner?: LockOwner
  /** False when the holder is certainly gone, so its lock is taken at once. Without it only the age counts. */
  isAlive?: (owner: LockOwner) => boolean
  /** A lock not refreshed for this long is taken over. Default 2 minutes. */
  staleMs?: number
  /** How often a held lock is refreshed. Default 30 seconds. */
  heartbeatMs?: number
  now?: () => number
}

export interface HeldLock {
  /** Still ours? Ask before an act that must not happen twice: a computer that slept may have lost the lock. */
  held(): Promise<boolean>
  release(): Promise<void>
}

export interface FileLock {
  /** Null when another holds it. Not re-entrant. */
  tryLock(name: string): Promise<HeldLock | null>
  /** The same as the `claim` port of a stored flow run. */
  claim(name: string): Promise<(() => Promise<void>) | null>
}

interface LockRecord extends LockOwner {
  token: string
  at: number
}

export function createFileLock(options: FileLockOptions): FileLock {
  const { files, dir, owner = {}, isAlive, staleMs = 120_000, heartbeatMs = 30_000, now = Date.now } = options

  const read = async (path: string): Promise<{ raw: string; record?: LockRecord } | undefined> => {
    const raw = await files.readTextFile(path)
    if (raw === undefined) return undefined
    try {
      const record = JSON.parse(raw) as LockRecord
      return typeof record?.token === 'string' && typeof record.at === 'number' ? { raw, record } : { raw }
    } catch {
      return { raw }
    }
  }

  const isStale = async (path: string): Promise<boolean> => {
    const found = await read(path)
    if (!found) return true
    if (found.record) return isAlive?.(found.record) === false || now() - found.record.at > staleMs
    // Unreadable: either being written this instant, or left by a crash. Unchanged after a moment means left.
    await new Promise((resolve) => setTimeout(resolve, 50))
    return (await files.readTextFile(path)) === found.raw
  }

  /** Replaces a stale lock. Only the holder of the takeover file may, so two processes cannot both replace it. */
  const takeOver = async (path: string, contents: string): Promise<boolean> => {
    const guard = `${path}.takeover`
    if (!(await files.createTextFile(guard, JSON.stringify({ token: 'takeover', at: now(), ...owner })))) {
      // Another is taking over, or died doing so; clear a dead one for the next attempt.
      if (await isStale(guard)) await files.removeFile(guard)
      return false
    }
    try {
      if (!(await isStale(path))) return false
      await atomicWriteText(files, path, contents)
      return true
    } finally {
      await files.removeFile(guard)
    }
  }

  const tryLock = async (name: string): Promise<HeldLock | null> => {
    await files.mkdir(dir)
    const path = `${dir}/${safeFileStem(name)}.lock`
    const token = crypto.randomUUID()
    const contents = () => JSON.stringify({ token, at: now(), ...owner })
    if (!(await files.createTextFile(path, contents())) && !((await isStale(path)) && (await takeOver(path, contents())))) return null
    const held = async () => (await read(path))?.record?.token === token
    let beat: Promise<void> = Promise.resolve()
    const timer = setInterval(() => {
      beat = beat.then(async () => { if (await held()) await atomicWriteText(files, path, contents()) }).catch(() => {})
    }, heartbeatMs)
    ;(timer as unknown as { unref?: () => void }).unref?.()
    return {
      held,
      async release() {
        clearInterval(timer)
        await beat
        if (await held()) await files.removeFile(path)
      },
    }
  }

  return {
    tryLock,
    async claim(name) {
      const lock = await tryLock(name)
      return lock && (() => lock.release())
    },
  }
}
