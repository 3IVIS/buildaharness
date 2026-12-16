// The browser's ports for a generated app: the same `Platform` shape ports.ts defines for Node.
//  - FsBackend: in memory, written through to IndexedDB so uploaded documents, kept records and pending approvals survive a reload.
//    There is no folder on the user's disk; documents arrive from a file input and live under /docs.
//  - SettingsStore: localStorage (the spending total and other small values). It never holds the API key.
import type { FsBackend, SettingsStore } from '@buildaharness/runtime'

export interface BrowserFs extends FsBackend {
  /** Every path and its size, for the page's document list. */
  list(): { path: string; size: number }[]
  clear(): Promise<void>
}

const DB = 'bah-browser-run'
const STORE = 'files'

function open(): Promise<IDBDatabase | undefined> {
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB, 1)
      req.onupgradeneeded = () => req.result.createObjectStore(STORE)
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(undefined)
    } catch {
      resolve(undefined) // no IndexedDB (private window, blocked): the files live as long as the tab
    }
  })
}

const tx = <T>(db: IDBDatabase, mode: IDBTransactionMode, use: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    const req = use(db.transaction(STORE, mode).objectStore(STORE))
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })

export async function openBrowserFs(): Promise<BrowserFs> {
  const db = await open()
  const files = new Map<string, string>()
  const dirs = new Set<string>()
  const parents = (path: string): void => {
    for (let p = path.slice(0, path.lastIndexOf('/')); p; p = p.slice(0, p.lastIndexOf('/'))) dirs.add(p)
  }
  if (db) {
    const keys = (await tx(db, 'readonly', (s) => s.getAllKeys())) as string[]
    const values = (await tx(db, 'readonly', (s) => s.getAll())) as string[]
    keys.forEach((k, i) => {
      files.set(k, values[i]!)
      parents(k)
    })
  }
  const put = async (path: string, text: string): Promise<void> => void (db && (await tx(db, 'readwrite', (s) => s.put(text, path))))
  const del = async (path: string): Promise<void> => void (db && (await tx(db, 'readwrite', (s) => s.delete(path))))
  return {
    async readTextFile(path) {
      return files.get(path)
    },
    async writeTextFile(path, contents) {
      parents(path)
      files.set(path, contents)
      await put(path, contents)
    },
    async removeFile(path) {
      files.delete(path)
      await del(path)
    },
    async mkdir(path) {
      parents(path)
      dirs.add(path)
    },
    async readDir(dir) {
      const names = new Set<string>()
      for (const key of [...files.keys(), ...dirs]) if (key.startsWith(`${dir}/`)) names.add(key.slice(dir.length + 1).split('/')[0]!)
      return [...names]
    },
    async rename(from, to) {
      const text = files.get(from)
      if (text === undefined) throw new Error(`ENOENT ${from}`)
      parents(to)
      files.set(to, text)
      files.delete(from)
      await put(to, text)
      await del(from)
    },
    async stat(path) {
      if (files.has(path)) return { isDirectory: false, size: new TextEncoder().encode(files.get(path)!).length }
      return dirs.has(path) ? { isDirectory: true, size: 0 } : undefined
    },
    list: () => [...files].map(([path, text]) => ({ path, size: text.length })).sort((a, b) => a.path.localeCompare(b.path)),
    async clear() {
      files.clear()
      dirs.clear()
      if (db) await tx(db, 'readwrite', (s) => s.clear())
    },
  }
}

/** Small saved values in localStorage under one prefix; in memory when storage is blocked. */
export function localSettingsStore(prefix: string): SettingsStore {
  const memory = new Map<string, unknown>()
  return {
    async getSetting(key) {
      try {
        const raw = localStorage.getItem(prefix + key)
        return raw === null ? undefined : JSON.parse(raw)
      } catch {
        return memory.get(key)
      }
    },
    async setSetting(key, value) {
      memory.set(key, value)
      try {
        localStorage.setItem(prefix + key, JSON.stringify(value))
      } catch {
        // storage blocked: the value lives in memory only
      }
    },
  }
}
