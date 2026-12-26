// A store of text records that each hold a bundle (text plus the data about it), plus the small mechanics every such store and its service need:
// the store port, an in-memory store, a store on a key-value memory adapter (an index, one record per id, settings), the next free numbered id,
// a check for web addresses, a clipped label, writes that wait their turn per record, and the three-way merge of a list by id.
// Generic over the bundle and the reference types; knows nothing of articles. Pure: no node:* and no DOM imports.
import type { MemoryAdapter } from '../memory/adapter'
import { createKeyedQueue, type KeyedQueue } from './keyed-queue'
import type { SettingsStore } from './settings-store'

/** The port: what a service needs to keep records. `Ref` is the short form listed in an index. */
export interface TextStore<B, Ref extends { id: string }> extends SettingsStore {
  list(): Promise<Ref[]>
  load(id: string): Promise<B | undefined>
  save(id: string, bundle: B): Promise<void>
  remove(id: string): Promise<void>
  /** Deletes every record and every setting. Optional: a store that cannot leaves the host to remove the records one by one. */
  clearAll?(): Promise<void>
}

/** Thrown by `refuseRemovedSaves`. The message is one a person can read. */
export class RecordRemovedError extends Error {
  constructor() { super('This item was deleted, so nothing was saved to it.') }
}

/**
 * A store that does not bring back a record removed elsewhere (another tab, another window). A record this object has loaded or saved, and that
 * is no longer there, is not written again: `save` throws `RecordRemovedError`. A new record, and one this object removed itself, save as usual.
 */
export function refuseRemovedSaves<B, Ref extends { id: string }>(store: TextStore<B, Ref>): TextStore<B, Ref> {
  const seen = new Set<string>()
  const clearAll = store.clearAll?.bind(store)
  return {
    ...store,
    async load(id) {
      const b = await store.load(id)
      if (b !== undefined) seen.add(id)
      return b
    },
    async save(id, bundle) {
      // A record that cannot be read is still there.
      if (seen.has(id) && !(await store.load(id).then((b) => b !== undefined, () => true))) throw new RecordRemovedError()
      await store.save(id, bundle)
      seen.add(id)
    },
    async remove(id) {
      await store.remove(id)
      seen.delete(id)
    },
    clearAll: clearAll && (async () => { await clearAll(); seen.clear() }),
  }
}

/** A store that lives as long as the object (tests, a sample). Bundles are copied in and out, so a caller cannot change what is stored. */
export function createMemoryTextStore<B, Ref extends { id: string }>(refOf: (id: string, bundle: B) => Ref): TextStore<B, Ref> {
  const bundles = new Map<string, B>()
  const settings = new Map<string, unknown>()
  return {
    async list() {
      return [...bundles.entries()].map(([id, b]) => refOf(id, b))
    },
    async load(id) {
      const b = bundles.get(id)
      return b ? structuredClone(b) : undefined
    },
    async save(id, bundle) {
      bundles.set(id, structuredClone(bundle))
    },
    async remove(id) {
      bundles.delete(id)
    },
    async clearAll() {
      bundles.clear()
      settings.clear()
    },
    async getSetting(key) {
      return settings.get(key)
    },
    async setSetting(key, value) {
      if (value === undefined) settings.delete(key)
      else settings.set(key, value)
    },
  }
}

export interface MemoryAdapterTextStoreOptions<B, Ref extends { id: string }, Stored> {
  memory: MemoryAdapter
  /** The key prefix, e.g. `writer`. Keys are `<ns>:index`, `<ns>:<recordWord>:<id>` and `<ns>:setting:<key>`. */
  namespace: string
  /** The word in the record key, e.g. `article`. */
  recordWord: string
  /** The stored form of a bundle. */
  serialize(bundle: B): Stored
  /** Reads the stored form back completely, or refuses with a reason. Nothing is half-loaded. */
  read(stored: Stored): { ok: true; bundle: B } | { ok: false; reason: string }
  refOf(id: string, bundle: B): Ref
  /** True for an index entry worth keeping (default: any object with a string id). */
  validRef?(ref: unknown): ref is Ref
  /** The message for a record that cannot be read (default: `Record <id> could not be read: <reason>`). */
  unreadable?(id: string, reason: string): string
}

/** A store on any key-value `MemoryAdapter`: each record is saved in its stored form, a damaged one is refused with a reason, and an index lists the records. */
export function createMemoryAdapterTextStore<B, Ref extends { id: string }, Stored>(options: MemoryAdapterTextStoreOptions<B, Ref, Stored>): TextStore<B, Ref> {
  const { memory } = options
  const indexKey = `${options.namespace}:index`
  const recordKey = (id: string): string => `${options.namespace}:${options.recordWord}:${id}`
  const settingKey = (key: string): string => `${options.namespace}:setting:${key}`
  const valid = options.validRef ?? ((r: unknown): r is Ref => !!r && typeof r === 'object' && typeof (r as { id?: unknown }).id === 'string')
  async function readIndex(): Promise<Ref[]> {
    const raw = await memory.get(indexKey)
    return Array.isArray(raw) ? (raw as unknown[]).filter(valid) : []
  }
  return {
    list: readIndex,
    async load(id) {
      const raw = await memory.get(recordKey(id))
      if (!raw || typeof raw !== 'object') return undefined
      const loaded = options.read(raw as Stored)
      if (!loaded.ok) throw new Error(options.unreadable ? options.unreadable(id, loaded.reason) : `Record ${id} could not be read: ${loaded.reason}`)
      return loaded.bundle
    },
    async save(id, bundle) {
      await memory.set(recordKey(id), options.serialize(bundle))
      const index = await readIndex()
      const ref = options.refOf(id, bundle)
      await memory.set(indexKey, index.some((r) => r.id === id) ? index.map((r) => (r.id === id ? ref : r)) : [...index, ref])
    },
    async remove(id) {
      await memory.delete(recordKey(id))
      await memory.set(indexKey, (await readIndex()).filter((r) => r.id !== id))
    },
    clearAll: memory.clear ? () => memory.clear!() : undefined,
    async getSetting(key) {
      return memory.get(settingKey(key))
    },
    async setSetting(key, value) {
      if (value === undefined) await memory.delete(settingKey(key))
      else await memory.set(settingKey(key), value)
    },
  }
}

/**
 * The next free id of the form `make(n)`: n starts at the number of ids already taken plus one (or `start`) and goes up while the id is taken.
 * `taken` is the ids in use, as a list or a set.
 */
export function nextNumberedId(taken: Iterable<string>, make: (n: number) => string, start?: number): string {
  const used = taken instanceof Set ? taken : new Set(taken)
  let n = start ?? used.size + 1
  while (used.has(make(n))) n++
  return make(n)
}

/** True for an http or https address; anything else (file:, javascript:, a bare word) is never fetched. */
export function isHttpAddress(address: string): boolean {
  try {
    const { protocol } = new URL(address)
    return protocol === 'http:' || protocol === 'https:'
  } catch {
    return false
  }
}

/** A text cut to `max` characters with an ellipsis. */
export function clipText(text: string, max = 400): string {
  return text.length > max ? `${text.slice(0, max)}…` : text
}

/** A short label from an instruction: white space collapsed, cut to `max` characters. */
export function clipLabel(text: string, max = 60): string {
  const t = text.replace(/\s+/g, ' ').trim()
  return t.length > max ? `${t.slice(0, max)}…` : t
}

const writeQueues = new WeakMap<object, KeyedQueue>()

/**
 * Runs `task` after every earlier queued write to the same record of the same store has settled, so two writes that each read the record first
 * cannot undo each other. The queue belongs to the store object and is dropped with it; a failed write does not stop the next.
 */
export function writeInTurn<T>(store: object, recordId: string, task: () => Promise<T>): Promise<T> {
  let q = writeQueues.get(store)
  if (!q) writeQueues.set(store, (q = createKeyedQueue()))
  return q.run(recordId, task)
}

/**
 * Three-way add by id: the items of `next` that `base` does not have are added to `current`. An id already taken in the meantime gets the next free one
 * from `newId(item, taken)`, and the change is noted in `renamed` (old id to new id) so references can follow.
 */
export function addNewById<T extends { id: string }>(current: readonly T[], base: readonly T[], next: readonly T[], newId: (item: T, taken: readonly T[]) => string, renamed: Map<string, string>): T[] {
  const old = new Set(base.map((x) => x.id))
  const out = [...current]
  for (const item of next.filter((x) => !old.has(x.id))) {
    const id = out.some((x) => x.id === item.id) ? newId(item, [...out, ...next]) : item.id
    if (id !== item.id) renamed.set(item.id, id)
    out.push({ ...item, id })
  }
  return out
}

/** Writes part of a stored record, merged with what is stored now. Skipped when the record is gone or when the write would change nothing. */
export async function updateRecordParts<B, Ref extends { id: string }, P>(
  store: TextStore<B, Ref>,
  id: string,
  next: P,
  o: { pick(bundle: B): P; put(bundle: B, parts: P): B; merge?(current: P, next: P): P },
): Promise<void> {
  const b = await store.load(id)
  if (!b) return
  const current = o.pick(b)
  const merged = o.merge ? o.merge(current, next) : next
  if (JSON.stringify(merged) === JSON.stringify(current)) return
  await store.save(id, o.put(b, merged))
}

/** The text with one heading line rewritten (the heading lives in the text, so the section keeps its identity). `opening` for a section with no heading line, `empty` for a heading with no words. */
export function renameSectionHeading(markdown: string, section: { level: number; span: { start: number } }, heading: string): { ok: true; markdown: string } | { ok: false; code: 'opening' | 'empty' } {
  if (section.level < 1) return { ok: false, code: 'opening' }
  const clean = heading.split(/\s+/).filter(Boolean).join(' ')
  if (!clean) return { ok: false, code: 'empty' }
  const lineEnd = markdown.indexOf('\n', section.span.start)
  const end = lineEnd === -1 ? markdown.length : lineEnd
  return { ok: true, markdown: `${markdown.slice(0, section.span.start)}${'#'.repeat(section.level)} ${clean}${markdown.slice(end)}` }
}

/** A note with one more block added at the end after a blank line; the note is returned as it was when the block is only white space. */
export function appendBlock(existing: string | undefined, add: string): string {
  const text = add.trim()
  const have = (existing ?? '').trimEnd()
  if (!text) return existing ?? ''
  return have ? `${have}\n\n${text}` : text
}

/** The web search query for a stretch of text: Markdown marks taken out, white space collapsed, at most 200 characters. */
export function searchQueryFor(text: string): string {
  return text.replace(/[#*_`>[\]]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200)
}

/** Search results worth showing: web addresses only, none already held (by address), the first `max`, each field clipped. */
export function usableSearchResults(results: readonly { title: string; url: string; snippet: string }[], held: ReadonlySet<string | undefined>, max = 5): { title: string; url: string; snippet: string }[] {
  return results
    .filter((r) => isHttpAddress(r.url) && !held.has(r.url))
    .slice(0, max)
    .map((r) => ({ title: r.title.slice(0, 200), url: r.url, snippet: r.snippet.slice(0, 300) }))
}
