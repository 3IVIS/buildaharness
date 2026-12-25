import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'

/**
 * What a person typed and has not saved yet. A screen component may go away at any moment (another item, tab, panel or app, a reload or a
 * close), so typed text is never kept in the component: it is kept here, written the moment it is typed, together with the stored value it
 * was typed over. When that stored value has changed since, the draft is `stale`: it is shown beside the newer value and never saved by
 * itself.
 *
 * `memoryOnly` is for secrets (keys, tokens): they survive a component going away, never a reload, and are not written to disk.
 */
export interface Draft<T = unknown> {
  /** The stored value the person started from, as JSON. */
  base: string
  value: T
}

export interface DraftOptions {
  memoryOnly?: boolean
}

const PREFIX = 'aielia.draft:'
const memory = new Map<string, Draft>()
/** The parsed form of what is in storage, so that a snapshot stays the same object until the stored string changes. */
const parsed = new Map<string, { raw: string; draft: Draft }>()
const listeners = new Set<() => void>()
const tell = (): void => listeners.forEach((l) => l())
const subscribe = (l: () => void): (() => void) => {
  listeners.add(l)
  return () => void listeners.delete(l)
}

export function readDraft<T = unknown>(key: string): Draft<T> | undefined {
  const held = memory.get(key)
  if (held) return held as Draft<T>
  let raw: string | null = null
  try { raw = window.localStorage.getItem(PREFIX + key) } catch { /* no storage: memory only */ }
  if (raw === null) return undefined
  const cached = parsed.get(key)
  if (cached?.raw === raw) return cached.draft as Draft<T>
  try {
    const draft = JSON.parse(raw) as Draft
    parsed.set(key, { raw, draft })
    return draft as Draft<T>
  } catch {
    return undefined
  }
}

/** Keeps `value`, typed over `stored`. The base of a draft already held stays; a value equal to the stored one is no draft. */
export function writeDraft<T>(key: string, value: T, stored: T, options: DraftOptions = {}): void {
  const now = JSON.stringify(stored)
  if (JSON.stringify(value) === now) return dropDraft(key)
  putDraft(key, { base: readDraft(key)?.base ?? now, value }, options)
}

/** Writes a draft as it stands (used to move its base when the stored value becomes what was saved from it). */
export function putDraft<T>(key: string, draft: Draft<T>, options: DraftOptions = {}): void {
  memory.delete(key)
  if (options.memoryOnly) memory.set(key, draft)
  else {
    // A full or refused storage still keeps the text while the page is open.
    try { window.localStorage.setItem(PREFIX + key, JSON.stringify(draft)) } catch { memory.set(key, draft) }
  }
  tell()
}

export function dropDraft(key: string): void {
  const had = memory.delete(key)
  parsed.delete(key)
  let stored = false
  try {
    stored = window.localStorage.getItem(PREFIX + key) !== null
    if (stored) window.localStorage.removeItem(PREFIX + key)
  } catch { /* nothing was stored */ }
  if (had || stored) tell()
}

/** Forgets every draft whose key starts with `prefix`: part of "delete all my data". */
export function dropDrafts(prefix = ''): void {
  for (const key of [...memory.keys()]) if (key.startsWith(prefix)) memory.delete(key)
  try {
    const all = Array.from({ length: window.localStorage.length }, (_, i) => window.localStorage.key(i))
    for (const key of all) if (key?.startsWith(PREFIX + prefix)) window.localStorage.removeItem(key)
  } catch { /* nothing was stored */ }
  parsed.clear()
  tell()
}

/**
 * Forgets what was typed for an item that has been removed. Numbered ids are used again (`t1`), so a kept draft would otherwise turn up
 * in the next item. `scope` is what `ids` belong to: going to another scope forgets nothing. `belongs` says which keys are the item's.
 */
export function useDropDraftsOfRemoved(scope: string | undefined, ids: readonly string[], belongs: (key: string, id: string) => boolean): void {
  const before = useRef<{ scope?: string; ids: readonly string[] }>({ ids: [] })
  const now = ids.join('\n')
  useEffect(() => {
    const was = before.current
    before.current = { scope, ids }
    if (scope === undefined || was.scope !== scope) return
    const gone = was.ids.filter((id) => !ids.includes(id))
    if (gone.length === 0) return
    const kept = [...memory.keys()]
    try {
      for (let i = 0; i < window.localStorage.length; i++) {
        const key = window.localStorage.key(i)
        if (key?.startsWith(PREFIX)) kept.push(key.slice(PREFIX.length))
      }
    } catch { /* nothing was stored */ }
    for (const key of kept) if (gone.some((id) => belongs(key, id))) dropDraft(key)
  }, [scope, now]) // eslint-disable-line react-hooks/exhaustive-deps
}

export interface DraftState<T> {
  /** The draft, or the stored value when nothing was typed. */
  value: T
  set: (value: T) => void
  clear: () => void
  /** Something typed is being kept. */
  held: boolean
  /** The stored value changed after the person started typing. */
  stale: boolean
}

/** A form value that is saved by its own button: kept until `clear` (saved or cancelled). */
export function useDraft<T>(key: string, stored: T, options: DraftOptions = {}): DraftState<T> {
  const draft = useSyncExternalStore(subscribe, () => readDraft<T>(key))
  const now = JSON.stringify(stored)
  const held = draft !== undefined && JSON.stringify(draft.value) !== now
  const memoryOnly = options.memoryOnly
  const set = useCallback((value: T) => writeDraft(key, value, stored, { memoryOnly }), [key, now, memoryOnly]) // eslint-disable-line react-hooks/exhaustive-deps
  const clear = useCallback(() => dropDraft(key), [key])
  return { value: held ? draft.value : stored, set, clear, held, stale: held && draft.base !== now }
}

/** What a save resolves to when it did not store the value: the typed text stays held. */
export const KEEP_DRAFT = 'keep-draft'

export interface LeaveFieldOptions extends DraftOptions {
  /** For long texts: when the stored value changed meanwhile, both changes are put together where they do not touch the same words. */
  merge?: (base: string, mine: string, theirs: string) => { text: string; conflict: boolean }
  /** False while the stored value is still being read: nothing is saved or called stale until then. */
  ready?: boolean
  /** What is saved for what was typed; `undefined` means nothing should be (the field goes back). */
  normalize?: (typed: string) => string | undefined
}

export interface LeaveField {
  text: string
  set: (text: string) => void
  /** Saves what is held, as leaving the field does. */
  commit: () => void
  /** Forgets what was typed (Escape). */
  revert: () => void
  /** The stored value moved on: `text` is shown but not saved until the person says which to keep. */
  stale: boolean
  /** Saves what was typed over the newer stored value. */
  keepMine: () => void
  /** The last save did not store it; `commit` tries again. */
  failed: boolean
  /** Something typed is not stored yet. */
  held: boolean
}

/**
 * A field that is saved when it is left. Leaving includes the component going away, and what a reload or close cut off is saved when the
 * field is next shown, unless the stored value has changed meanwhile. The component holding it must be keyed by `key`.
 */
export function useLeaveField(key: string, stored: string, save: (text: string) => unknown, options: LeaveFieldOptions = {}): LeaveField {
  const { ready = true, memoryOnly, merge } = options
  const [failed, setFailed] = useState(false)
  const draft = useDraft(key, stored, { memoryOnly })
  const live = useRef({ stored, save, ready, normalize: options.normalize })
  useLayoutEffect(() => { live.current = { stored, save, ready, normalize: options.normalize } })
  /** What was last handed to `save`: as typed, so a second leave does not save it twice, and as saved. */
  const sent = useRef<{ typed?: string; saved?: string }>({})

  const commit = useCallback((): void => {
    const held = readDraft<string>(key)
    const { stored: now, save: keep, ready: known, normalize } = live.current
    if (!held || !known) return
    const next = normalize ? normalize(held.value) : held.value
    if (next === undefined || next === now) return dropDraft(key)
    if (held.base !== JSON.stringify(now) || sent.current.typed === held.value) return
    sent.current = { typed: held.value, saved: next }
    const done = (): void => { if (readDraft<string>(key)?.value === held.value) dropDraft(key) }
    const not = (): void => { sent.current = {}; setFailed(true) }
    setFailed(false)
    const result = keep(next)
    // A save that fails leaves the draft, to be tried again.
    if (result && typeof (result as PromiseLike<unknown>).then === 'function') void (result as PromiseLike<unknown>).then((r) => (r === KEEP_DRAFT ? not() : done()), not)
    else if (result === KEEP_DRAFT) not()
    else done()
  }, [key])

  // The stored value became what was saved from here, while more was typed: what is held now is typed over that.
  useEffect(() => {
    const held = readDraft<string>(key)
    if (!held || !ready || held.base === JSON.stringify(stored)) return
    if (sent.current.saved === stored) putDraft(key, { base: JSON.stringify(stored), value: held.value }, { memoryOnly })
    else if (merge) {
      const both = merge(JSON.parse(held.base) as string, held.value, stored)
      if (!both.conflict) putDraft(key, { base: JSON.stringify(stored), value: both.text }, { memoryOnly })
    }
  }, [key, stored, memoryOnly, ready, merge])
  // What a reload or a close cut off is saved now; and leaving the screen saves, as leaving the field does.
  useEffect(() => { if (ready) commit() }, [ready, commit])
  useEffect(() => () => commit(), [commit])

  const set = useCallback((text: string): void => { sent.current.typed = undefined; setFailed(false); draft.set(text) }, [draft.set]) // eslint-disable-line react-hooks/exhaustive-deps
  const keepMine = (): void => {
    const held = readDraft<string>(key)
    if (!held) return
    putDraft(key, { base: JSON.stringify(stored), value: held.value }, { memoryOnly })
    sent.current = {}
    commit()
  }
  return { text: draft.value, set, commit, revert: draft.clear, stale: ready && draft.stale, keepMine, failed: failed && draft.held, held: draft.held }
}
