import type { FsBackend } from '../memory/fs-backend'

/**
 * Writes `contents` to `path` through a temporary file and a rename when the backend can rename, so a reader sees the old
 * file or the new one, never half of one. A backend that cannot rename gets a plain write.
 */
export async function atomicWriteText(backend: FsBackend, path: string, contents: string): Promise<void> {
  if (!backend.rename) {
    await backend.writeTextFile(path, contents)
    return
  }
  const tmp = `${path}.tmp-${crypto.randomUUID()}`
  await backend.writeTextFile(tmp, contents)
  await backend.rename(tmp, path)
}

/**
 * A file name stem for an id. Characters outside letters, digits, `_` and `-` become `_`; because that loses information
 * (`a/b` and `a_b` alike), an id that needed rewriting gets a hash of the original appended. An id that was already safe
 * keeps its own name.
 */
export function safeFileStem(id: string): string {
  const safe = id.replace(/[^a-zA-Z0-9_-]/g, '_')
  if (safe === id) return safe
  let h = 0x811c9dc5
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 0x01000193) >>> 0
  return `${safe}-${h.toString(16)}`
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- T names the record type the store reads and writes
export interface KeyedRecordStoreOptions<T> {
  backend: FsBackend
  /** The folder the records live in. Made on the first write. */
  dir: string
  /** What follows the key in each file name, e.g. `.plan.json`. */
  suffix: string
  /**
   * The check on what was read (after `upgrade`). Returns false, or throws, for a record that does not fit. Without it any
   * JSON is accepted as `T`.
   */
  validate?: (value: unknown) => boolean
  /** Maps a record from an older format to the current one. `version` is the record's `versionField`, when one is set. */
  upgrade?: (value: unknown, version: unknown) => unknown
  /** The field of the stored object that holds its format version. It is written by `put` as given (the caller puts it in the record). */
  versionField?: string
  /** Spaces of indentation in the written JSON. Default 2. */
  indent?: number
}

export type KeyedRecordRead<T> =
  | { status: 'ok'; value: T }
  | { status: 'missing' }
  /** `invalid`: it parsed but does not fit. `unreadable`: the file could not be read, or is not JSON, or `upgrade` or `validate` threw. */
  | { status: 'corrupt'; reason: 'invalid' | 'unreadable'; error?: unknown }

export interface KeyedRecordStore<T> {
  /** The path a key's file has. */
  pathOf(key: string): string
  get(key: string): Promise<KeyedRecordRead<T>>
  /** Writes (and makes the folder first). Throws when the write fails. */
  put(key: string, value: T): Promise<void>
  /** Removes the file; nothing happens when there is none. A failing backend throws. */
  remove(key: string): Promise<void>
  /** The keys that have a file, by name (the file-name stem, i.e. the key as `safeFileStem` made it), with each record read. A corrupt record is listed as corrupt and never touched. */
  list(): Promise<{ key: string; read: KeyedRecordRead<T> }[]>
}

/**
 * Records of one kind kept as JSON files in a folder, by key: written atomically, read back through a check and an upgrade of
 * older formats, a record that does not read reported and left as it is.
 */
export function createKeyedRecordStore<T>(options: KeyedRecordStoreOptions<T>): KeyedRecordStore<T> {
  const { backend, dir, suffix, validate, upgrade, versionField, indent = 2 } = options
  const pathOf = (key: string): string => `${dir}/${safeFileStem(key)}${suffix}`

  const readPath = async (path: string): Promise<KeyedRecordRead<T>> => {
    let raw: string | undefined
    let value: unknown
    try {
      raw = await backend.readTextFile(path)
      if (raw === undefined) return { status: 'missing' }
      value = JSON.parse(raw)
      if (upgrade) {
        const version = versionField && typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[versionField] : undefined
        value = upgrade(value, version)
      }
      if (validate && !validate(value)) return { status: 'corrupt', reason: 'invalid' }
    } catch (error) {
      return { status: 'corrupt', reason: 'unreadable', error }
    }
    return { status: 'ok', value: value as T }
  }

  return {
    pathOf,
    get: (key) => readPath(pathOf(key)),
    async put(key, value) {
      await backend.mkdir(dir)
      await atomicWriteText(backend, pathOf(key), JSON.stringify(value, null, indent))
    },
    async remove(key) {
      await backend.removeFile(pathOf(key))
    },
    async list() {
      let names: string[]
      try {
        names = await backend.readDir(dir)
      } catch {
        return []
      }
      const out: { key: string; read: KeyedRecordRead<T> }[] = []
      for (const name of names.sort()) {
        if (!name.endsWith(suffix) || name.length === suffix.length) continue
        out.push({ key: name.slice(0, -suffix.length), read: await readPath(`${dir}/${name}`) })
      }
      return out
    },
  }
}
