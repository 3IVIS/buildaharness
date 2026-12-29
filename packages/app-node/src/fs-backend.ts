import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile, readdir, unlink, realpath, stat, rename, chmod } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { FsBackend } from '@buildaharness/runtime'
import { BUILDAHARNESS_DIR } from './paths.js'

function isEnoent(err: unknown): boolean {
  return (err as NodeJS.ErrnoException)?.code === 'ENOENT'
}

/** Opening a named pipe (or a device) waits for the other end, which may never come, so only ordinary files are opened. */
async function assertOrdinary(path: string): Promise<void> {
  const info = await stat(path).catch((err: unknown) => {
    if (isEnoent(err)) return undefined
    throw err
  })
  if (info && !info.isFile()) throw new Error(`not an ordinary file: ${path}`)
}

/** `readFile` as text, refusing anything but an ordinary file. A missing file fails as `readFile` does. */
export async function readOrdinaryTextFile(path: string): Promise<string> {
  await assertOrdinary(path)
  return readFile(path, 'utf-8')
}

/** `writeFile` of text, refusing to write into anything but an ordinary file (or a new one). */
export async function writeOrdinaryTextFile(path: string, contents: string): Promise<void> {
  await assertOrdinary(path)
  await writeFile(path, contents, 'utf-8')
}

/**
 * node:fs/promises-backed FsBackend.
 *
 * The same backend writes both an app's own state (transcripts, checkpoints, experience, reminders) and
 * the user's workspace files. Only paths under a private root are made owner-only, like the config and
 * activity log; other files keep the permissions they would get anyway.
 */
export function nodeFsBackend(options: { privateRoots?: string[] } = {}): FsBackend {
  const roots = (options.privateRoots ?? [join(homedir(), BUILDAHARNESS_DIR)]).map((root) => resolve(root))
  const isPrivate = (path: string): boolean =>
    roots.some((root) => {
      const rel = relative(root, resolve(path))
      return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)
    })
  // Best effort: a file system without permission bits, or a file owned by someone else, still gets written.
  const restrict = (path: string, mode: number): Promise<void> => chmod(path, mode).catch(() => {})

  return {
    async readTextFile(path) {
      try {
        return await readOrdinaryTextFile(path)
      } catch (err) {
        if (isEnoent(err)) return undefined
        throw err
      }
    },
    async writeTextFile(path, contents) {
      await assertOrdinary(path)
      if (!isPrivate(path)) return writeFile(path, contents, 'utf-8')
      await writeFile(path, contents, { encoding: 'utf-8', mode: 0o600 })
      await restrict(path, 0o600)
    },
    async createTextFile(path, contents) {
      try {
        await writeFile(path, contents, { encoding: 'utf-8', flag: 'wx', ...(isPrivate(path) && { mode: 0o600 }) })
        return true
      } catch (err) {
        if ((err as NodeJS.ErrnoException)?.code === 'EEXIST') return false
        throw err
      }
    },
    async removeFile(path) {
      try {
        await unlink(path)
      } catch (err) {
        if (!isEnoent(err)) throw err
      }
    },
    async mkdir(path) {
      if (!isPrivate(path)) {
        await mkdir(path, { recursive: true })
        return
      }
      await mkdir(path, { recursive: true, mode: 0o700 })
      await restrict(path, 0o700)
    },
    async readDir(path) {
      try {
        return await readdir(path)
      } catch (err) {
        if (isEnoent(err)) return []
        throw err
      }
    },
    async realpath(path) {
      return realpath(path)
    },
    async stat(path) {
      try {
        const info = await stat(path)
        return { isDirectory: info.isDirectory(), size: info.size, mtimeMs: info.mtimeMs, ctimeMs: info.ctimeMs, mode: info.mode & 0o7777 }
      } catch (err) {
        if (isEnoent(err)) return undefined
        throw err
      }
    },
    async chmod(path, mode) {
      await chmod(path, mode)
    },
    async rename(from, to) {
      await rename(from, to)
    },
  }
}

/**
 * Size and SHA-256 of a file's bytes, `undefined` when it does not exist. For `createFileMover`'s `fingerprint`: unlike a text reading it
 * tells two different binary files (Word, PDF, images) apart. Reads the whole file, so the caller limits what it asks about.
 */
export async function nodeFileFingerprint(path: string): Promise<string | undefined> {
  try {
    const bytes = await readFile(path)
    return `${bytes.length}:${createHash('sha256').update(bytes).digest('hex')}`
  } catch (err) {
    if (isEnoent(err)) return undefined
    throw err
  }
}

/** Whether the process that holds a lock is still there. For `createFileLock`'s `isAlive`, on one computer. */
export function nodeProcessAlive(owner: { pid?: number }): boolean {
  if (owner.pid === undefined) return true
  try {
    process.kill(owner.pid, 0)
    return true
  } catch (err) {
    return (err as NodeJS.ErrnoException).code !== 'ESRCH'
  }
}
