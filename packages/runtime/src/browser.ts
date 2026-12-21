// The browser's ports for an app built from parts: the same shapes the Node ports fill (`FsBackend`, `SettingsStore`),
// so a generated app core runs in a tab without change. Nothing here imports `node:*`.
//  - openIdbFsBackend: files in memory, written through to IndexedDB, so uploaded documents, kept records and pending
//    approvals survive a reload. There is no folder on the user's disk: documents arrive from a file input.
//  - createLocalSettingsStore: small values (the spending total) in localStorage; in memory when storage is blocked.
//  - createSessionKeyHolder: the API key lives in a closure and nowhere else.
//  - writeUploadedFiles / exportFiles: the two ways files cross the tab's edge.
import type { FsBackend } from './memory/fs-backend'
import type { SettingsStore } from './parts/settings-store'
import { DOCUMENT_DEFAULT_EXTENSIONS } from './parts/documents'

export interface BrowserFs extends FsBackend {
  stat(path: string): Promise<{ isDirectory: boolean; size: number } | undefined>
  rename(from: string, to: string): Promise<void>
  /** Every file and its size in bytes, sorted by path, for a document list. */
  list(): { path: string; size: number }[]
  clear(): Promise<void>
  /** Whether the files are kept across a reload (false when IndexedDB is blocked: they live as long as the tab). */
  readonly persistent: boolean
}

export interface IdbFsOptions {
  /** The database name; one per project keeps projects apart. Default `bah-files`. */
  dbName?: string
  /** Total text kept, in bytes (default 50 MB). A write over it is refused with a readable message. */
  maxTotalBytes?: number
  /** Defaults to the global `indexedDB`; `null` means none (files live as long as the tab). */
  factory?: IDBFactory | null
}

const STORE = 'files'
const bytes = (text: string): number => new TextEncoder().encode(text).length

function openDb(name: string, factory: IDBFactory | undefined): Promise<IDBDatabase | undefined> {
  return new Promise((resolve) => {
    try {
      if (!factory) return resolve(undefined)
      const req = factory.open(name, 1)
      req.onupgradeneeded = () => req.result.createObjectStore(STORE)
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(undefined)
      req.onblocked = () => resolve(undefined)
    } catch {
      resolve(undefined)
    }
  })
}

function readable(error: unknown): Error {
  const name = (error as { name?: string } | null)?.name
  if (name === 'QuotaExceededError') return new Error('The browser has no room left for these files. Remove some files or export your work, then try again.')
  return error instanceof Error ? error : new Error(String(error))
}

/**
 * Files for a tab. Reads come from memory; every change is written to IndexedDB in one transaction (a rename is a put and a
 * delete in the same transaction, so a crash leaves the old file or the new one, never both). `realpath` is absent: a tab has no links.
 */
export async function openIdbFsBackend(options: IdbFsOptions = {}): Promise<BrowserFs> {
  const factory = options.factory === null ? undefined : (options.factory ?? (typeof indexedDB === 'undefined' ? undefined : indexedDB))
  const db = await openDb(options.dbName ?? 'bah-files', factory)
  const maxTotal = options.maxTotalBytes ?? 50_000_000
  const files = new Map<string, string>()
  const dirs = new Set<string>()
  let total = 0
  const parents = (path: string): void => {
    for (let p = path.slice(0, path.lastIndexOf('/')); p; p = p.slice(0, p.lastIndexOf('/'))) dirs.add(p)
  }
  const commit = (work: (store: IDBObjectStore) => void): Promise<void> =>
    new Promise((resolve, reject) => {
      if (!db) return resolve()
      const t = db.transaction(STORE, 'readwrite')
      work(t.objectStore(STORE))
      t.oncomplete = () => resolve()
      t.onerror = () => reject(readable(t.error))
      t.onabort = () => reject(readable(t.error))
    })
  if (db) {
    await new Promise<void>((resolve) => {
      const store = db.transaction(STORE, 'readonly').objectStore(STORE)
      const cursor = store.openCursor()
      cursor.onsuccess = () => {
        const c = cursor.result
        if (!c) return resolve()
        files.set(String(c.key), String(c.value))
        c.continue()
      }
      cursor.onerror = () => resolve()
    })
    for (const [path, text] of files) {
      parents(path)
      total += bytes(text)
    }
  }
  const room = (path: string, text: string): void => {
    const next = total - bytes(files.get(path) ?? '') + bytes(text)
    if (next > maxTotal) throw new Error(`These files would use more than ${Math.round(maxTotal / 1_000_000)} MB, the most a tab keeps. Remove some files or export your work.`)
  }
  return {
    persistent: Boolean(db),
    async readTextFile(path) {
      return files.get(path)
    },
    async writeTextFile(path, contents) {
      room(path, contents)
      await commit((s) => void s.put(contents, path))
      total += bytes(contents) - bytes(files.get(path) ?? '')
      parents(path)
      files.set(path, contents)
    },
    async removeFile(path) {
      const old = files.get(path)
      if (old === undefined) return
      await commit((s) => void s.delete(path))
      total -= bytes(old)
      files.delete(path)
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
      room(to, text)
      await commit((s) => {
        s.put(text, to)
        if (from !== to) s.delete(from)
      })
      total += bytes(text) - bytes(files.get(to) ?? '')
      parents(to)
      files.set(to, text)
      if (from !== to) {
        files.delete(from)
        total -= bytes(text)
      }
    },
    async stat(path) {
      const text = files.get(path)
      if (text !== undefined) return { isDirectory: false, size: bytes(text) }
      return dirs.has(path) || [...files.keys()].some((k) => k.startsWith(`${path}/`)) ? { isDirectory: true, size: 0 } : undefined
    },
    list: () => [...files].map(([path, text]) => ({ path, size: bytes(text) })).sort((a, b) => (a.path < b.path ? -1 : 1)),
    async clear() {
      await commit((s) => void s.clear())
      files.clear()
      dirs.clear()
      total = 0
    },
  }
}

/** Ask the browser to keep this origin's storage when space is short. Resolves whether it was granted; never throws. */
export async function requestPersistentStorage(): Promise<boolean> {
  try {
    return (await navigator.storage?.persist?.()) ?? false
  } catch {
    return false
  }
}

/** Small saved values in localStorage under one prefix; in memory when storage is blocked. Never give it the API key. */
export function createLocalSettingsStore(prefix: string, storage?: Pick<Storage, 'getItem' | 'setItem'>): SettingsStore {
  const memory = new Map<string, unknown>()
  const area = (): Pick<Storage, 'getItem' | 'setItem'> | undefined => {
    try {
      return storage ?? localStorage
    } catch {
      return undefined
    }
  }
  return {
    async getSetting(key) {
      try {
        const raw = area()?.getItem(prefix + key)
        return raw === null || raw === undefined ? memory.get(key) : JSON.parse(raw)
      } catch {
        return memory.get(key)
      }
    },
    async setSetting(key, value) {
      memory.set(key, value)
      try {
        area()?.setItem(prefix + key, JSON.stringify(value))
      } catch {
        // storage blocked or full: the value lives in memory only
      }
    },
  }
}

export interface SessionKeyHolder {
  get(): string | undefined
  set(key: string): void
  clear(): void
  readonly present: boolean
}

/** The API key for this tab. It is held in a closure: it is not written anywhere, and serialising the holder fails. */
export function createSessionKeyHolder(): SessionKeyHolder {
  let key: string | undefined
  const holder: SessionKeyHolder = {
    get: () => key,
    set(next) {
      key = next.trim() || undefined
    },
    clear() {
      key = undefined
    },
    get present() {
      return key !== undefined
    },
  }
  Object.defineProperty(holder, 'toJSON', {
    value() {
      throw new Error('The API key holder is never serialised.')
    },
    enumerable: false,
  })
  return holder
}

export interface UploadLimits {
  /** With the dot. Default: the document extensions. */
  extensions?: string[]
  /** Default 1,000,000. */
  maxFileBytes?: number
  /** Default 1000. */
  maxFiles?: number
}

export interface UploadResult {
  written: string[]
  skipped: { name: string; reason: string }[]
}

/** A file from a file input, reduced to what is needed. A `File` fits. */
export interface UploadedFile {
  name: string
  size: number
  text(): Promise<string>
}

/** A name a person typed or a zip held, made safe as one file name: no folders, no dot segments, no controls, bounded. */
export function sanitiseUploadName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? ''
  const cleaned = base.replace(/[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩]/g, '').replace(/^\.+/, '').trim().slice(0, 200)
  return cleaned
}

/**
 * Put uploaded files under `root`, never over an existing file: a name that is taken gets "(2)", "(3)". Files over the limits, with
 * an unwanted extension or without a usable name are left out and listed with the reason. Text only: a binary type needs an extractor.
 */
export async function writeUploadedFiles(fs: FsBackend, root: string, files: ArrayLike<UploadedFile>, limits: UploadLimits = {}): Promise<UploadResult> {
  const wanted = new Set((limits.extensions ?? DOCUMENT_DEFAULT_EXTENSIONS).map((e) => e.toLowerCase()))
  const maxBytes = limits.maxFileBytes ?? 1_000_000
  const maxFiles = limits.maxFiles ?? 1000
  const out: UploadResult = { written: [], skipped: [] }
  await fs.mkdir(root)
  const existing = new Set(await fs.readDir(root))
  for (const file of Array.from(files)) {
    const name = sanitiseUploadName(file.name)
    const dot = name.lastIndexOf('.')
    const extension = dot <= 0 ? '' : name.slice(dot).toLowerCase()
    if (!name) out.skipped.push({ name: file.name, reason: 'no usable name' })
    else if (!wanted.has(extension)) out.skipped.push({ name, reason: `type ${extension || '(none)'} is not read by this app` })
    else if (file.size > maxBytes) out.skipped.push({ name, reason: `larger than ${maxBytes} bytes` })
    else if (existing.size >= maxFiles) out.skipped.push({ name, reason: `more than ${maxFiles} files` })
    else {
      let target = name
      for (let n = 2; existing.has(target); n++) target = dot <= 0 ? `${name} (${n})` : `${name.slice(0, dot)} (${n})${name.slice(dot)}`
      await fs.writeTextFile(`${root}/${target}`, await file.text())
      existing.add(target)
      out.written.push(target)
    }
  }
  return out
}

/** Every file under `root`, for a download: the tab's copy is the only copy there is. */
export async function exportFiles(fs: FsBackend, root: string): Promise<{ path: string; text: string }[]> {
  const out: { path: string; text: string }[] = []
  const walk = async (dir: string): Promise<void> => {
    for (const name of (await fs.readDir(dir)).sort()) {
      const path = `${dir}/${name}`
      const info = await fs.stat?.(path)
      if (info?.isDirectory) await walk(path)
      else {
        const text = await fs.readTextFile(path)
        if (text !== undefined) out.push({ path: path.slice(root.length + 1), text })
      }
    }
  }
  await walk(root)
  return out
}

// Provider directions and key checks, for the screens that ask for a key (the same wording Aielia shows).
export { cleanApiKey, checkApiKeyFormat, testApiKey } from './parts/provider-setup'
export { PROVIDER_GUIDES, getProviderGuide, keyedBackend, checkProviderKey, testProviderKey } from './parts/provider-guides'
export type { KeyedBackend, ProviderGuideInfo } from './parts/provider-guides'
