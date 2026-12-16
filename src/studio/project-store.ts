// The projects kept in this browser: the bytes of each .bah (design, cases, provider and cap; never a key or documents), by name, in
// IndexedDB. Saving the same name again replaces it. Where IndexedDB is not available (`factory: null`, or a browser that blocks it)
// the store says so and keeps nothing, so the page can tell the person instead of pretending.

export interface StoredProject {
  name: string
  savedAt: string
  size: number
}

export interface ProjectStore {
  readonly persistent: boolean
  list(): Promise<StoredProject[]>
  put(name: string, bytes: Uint8Array): Promise<void>
  get(name: string): Promise<Uint8Array | undefined>
  remove(name: string): Promise<void>
}

const STORE = 'projects'

function wrap<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('The browser store failed.'))
  })
}

export async function openProjectStore(options: { dbName?: string; factory?: IDBFactory | null; now?: () => Date } = {}): Promise<ProjectStore> {
  const factory = options.factory === undefined ? (typeof indexedDB === 'undefined' ? null : indexedDB) : options.factory
  if (!factory) {
    return {
      persistent: false,
      list: async () => [],
      put: async () => { throw new Error('This browser blocks storage, so the project cannot be kept here. Export it as a file instead.') },
      get: async () => undefined,
      remove: async () => undefined,
    }
  }
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = factory.open(options.dbName ?? 'buildaharness-projects', 1)
    open.onupgradeneeded = () => open.result.createObjectStore(STORE, { keyPath: 'name' })
    open.onsuccess = () => resolve(open.result)
    open.onerror = () => reject(open.error ?? new Error('The browser store could not be opened.'))
  })
  const store = (mode: IDBTransactionMode) => db.transaction(STORE, mode).objectStore(STORE)
  const now = options.now ?? (() => new Date())
  return {
    persistent: true,
    async list() {
      const rows = (await wrap(store('readonly').getAll())) as { name: string; savedAt: string; bytes: Uint8Array }[]
      return rows.map((r) => ({ name: r.name, savedAt: r.savedAt, size: r.bytes.byteLength })).sort((a, b) => b.savedAt.localeCompare(a.savedAt))
    },
    async put(name, bytes) {
      await wrap(store('readwrite').put({ name, savedAt: now().toISOString(), bytes }))
    },
    async get(name) {
      const row = (await wrap(store('readonly').get(name))) as { bytes: Uint8Array } | undefined
      return row?.bytes
    },
    async remove(name) {
      await wrap(store('readwrite').delete(name))
    },
  }
}
