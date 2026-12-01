import { mkdir, readFile, writeFile, readdir, unlink, realpath, stat, rename, chmod } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { FsBackend } from '@buildaharness/runtime'

function isEnoent(err: unknown): boolean {
  return (err as NodeJS.ErrnoException)?.code === 'ENOENT'
}

/**
 * node:fs/promises-backed FsBackend for the CLI. Deliberately not exported from
 * this package's index — only cli.ts imports it, so a browser build (chat-ui)
 * that only ever imports the package root never pulls a Node builtin into its
 * bundle.
 *
 * The same backend writes both Aielia's own state (transcripts, checkpoints, experience, reminders) and
 * the user's workspace files. Only paths under a private root are made owner-only, like the config and
 * activity log; other files keep the permissions they would get anyway.
 */
export function createNodeFsBackend(options: { privateRoots?: string[] } = {}): FsBackend {
  const roots = (options.privateRoots ?? [join(homedir(), '.buildaharness')]).map((root) => resolve(root))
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
        return await readFile(path, 'utf-8')
      } catch (err) {
        if (isEnoent(err)) return undefined
        throw err
      }
    },
    async writeTextFile(path, contents) {
      if (!isPrivate(path)) return writeFile(path, contents, 'utf-8')
      await writeFile(path, contents, { encoding: 'utf-8', mode: 0o600 })
      await restrict(path, 0o600)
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
        return { isDirectory: info.isDirectory(), size: info.size }
      } catch (err) {
        if (isEnoent(err)) return undefined
        throw err
      }
    },
    async rename(from, to) {
      await rename(from, to)
    },
  }
}
