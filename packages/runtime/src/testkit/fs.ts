// An in-memory FsBackend for tests: files, directories, and optionally rename, stat and failures.
import type { FsBackend } from '../memory/fs-backend'

export type FakeFs = FsBackend & { files: Map<string, string>; failWrite: Set<string>; failRead: Set<string> }

export function fakeFs(opts: { rename?: boolean; stat?: boolean } = {}): FakeFs {
  const files = new Map<string, string>()
  const dirs = new Set<string>()
  const failWrite = new Set<string>()
  const failRead = new Set<string>()
  const parents = (path: string): void => {
    for (let p = path.slice(0, path.lastIndexOf('/')); p; p = p.slice(0, p.lastIndexOf('/'))) dirs.add(p)
  }
  const fs: FakeFs = {
    files,
    failWrite,
    failRead,
    async readTextFile(path) {
      if (failRead.has(path)) throw new Error(`EIO ${path}`)
      return files.get(path)
    },
    async writeTextFile(path, contents) {
      if (failWrite.has(path)) throw new Error(`EACCES ${path}`)
      parents(path)
      files.set(path, contents)
    },
    async removeFile(path) {
      if (failWrite.has(path)) throw new Error(`EACCES ${path}`)
      files.delete(path)
    },
    async mkdir(path) {
      parents(path)
      dirs.add(path)
    },
    async readDir(dir) {
      const names = new Set<string>()
      for (const key of [...files.keys(), ...dirs]) {
        if (key.startsWith(`${dir}/`)) names.add(key.slice(dir.length + 1).split('/')[0]!)
      }
      return [...names]
    },
  }
  if (opts.rename !== false) {
    fs.rename = async (from, to) => {
      const content = files.get(from)
      if (content === undefined) throw new Error(`ENOENT ${from}`)
      files.delete(from)
      files.set(to, content)
    }
  }
  if (opts.stat !== false) {
    fs.stat = async (path) =>
      files.has(path) ? { isDirectory: false, size: files.get(path)!.length } : dirs.has(path) ? { isDirectory: true, size: 0 } : undefined
  }
  return fs
}

/** A promise opened by hand, to hold something in the middle of its work. */
export function gate<T = void>(): { promise: Promise<T>; open(value: T): void; fail(e: unknown): void } {
  let open!: (value: T) => void
  let fail!: (e: unknown) => void
  const promise = new Promise<T>((resolve, reject) => { open = resolve; fail = reject })
  return { promise, open, fail }
}
