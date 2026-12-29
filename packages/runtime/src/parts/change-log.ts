// Change, log and undo (README.md, "Change log"). The intent is recorded before the effect; undo never overwrites an item that
// changed since. What an "item" is belongs to the Subject.
import type { MemoryAdapter } from '../memory/adapter'
import { NotAppliedError, type ActionKind } from './approval'
import { canonicalJson, sha256Hex } from './canonical'

/** `null` as a state means "does not exist". States must be plain JSON. */
export interface Subject<S> {
  /** An id may not survive a change: `locator` is how to find the item again. Wait here for a slow writer. */
  read(id: string, locator?: unknown): Promise<S | null>
  /**
   * `from` is the state the caller just checked: a writer that can should compare it again immediately before writing, and
   * answer `untouched` with an error instead of overwriting something else. `mode` is the entry's saved permissions.
   */
  write(changes: { id: string; to: S | null; locator?: unknown; from?: S | null; mode?: number }[]): Promise<{ id: string; newId?: string; locator?: unknown; error?: string; untouched?: boolean }[]>
  /** Permissions to keep with an item that is about to be removed, so an undo can put them back. */
  modeOf?(id: string, locator?: unknown): Promise<number | undefined>
  same(a: S | null, b: S | null): boolean
  /**
   * For writes made of several steps: is `current` a half-way point between `from` and `to` that our own failed undo can have
   * left? Only then may a later undo continue from it. Without this, such an item reads as changed since.
   */
  halfway?(current: S | null, from: S | null, to: S | null): boolean
}

export interface ChangeEntry<S> {
  id: string
  before: S | null
  after: S | null
  locator?: unknown
  restored?: boolean
  /** `after` is not known: undo cannot check whether the item changed since, and the preview says so. */
  unchecked?: boolean
  /** Permission bits `before` had, for a subject that has them. */
  mode?: number
}

export interface LogRecord<S> {
  actionId: string
  kind: string
  label: string
  at: string
  /** Rises with each record, so the newest is known also when times tie or the clock steps back. */
  seq?: number
  status: 'applying' | 'applied' | 'partial' | 'undone' | 'partly_undone'
  entries: ChangeEntry<S>[]
  notUndoable: { id: string; reason: string }[]
  /** Fields an app's own stored shape needs back when it writes the record (a codec's room); the log itself never reads it. */
  extra?: Record<string, unknown>
}

export interface ChangeLogStore {
  put(record: LogRecord<any>): Promise<void>  
  get(actionId: string): Promise<LogRecord<any> | undefined>  
  /** Oldest first. */
  list(): Promise<LogRecord<any>[]>  
  remove(actionId: string): Promise<void>
}

const queues = new WeakMap<MemoryAdapter, Promise<unknown>>()
const STATUSES = ['applying', 'applied', 'partial', 'undone', 'partly_undone']
const isRecord = (x: unknown): x is LogRecord<unknown> => {
  const r = x as LogRecord<unknown> | null
  return typeof r === 'object' && r !== null && typeof r.actionId === 'string' && typeof r.kind === 'string' && typeof r.at === 'string'
    && STATUSES.includes(r.status) && Array.isArray(r.entries) && Array.isArray(r.notUndoable)
}

/**
 * The log over any MemoryAdapter. Keeps the newest `retain` records; what they hold includes prior content, so "delete all my
 * data" must call `clear()` or clear the adapter. The index is guarded within one process only.
 */
export function adapterLogStore(adapter: MemoryAdapter, opts: { prefix: string; retain: number }): ChangeLogStore & { clear(): Promise<void> } {
  const indexKey = `${opts.prefix}index`
  const keyOf = (id: string): string => `${opts.prefix}r:${id}`
  const retain = Math.max(1, Math.floor(opts.retain))
  const index = async (): Promise<string[]> => {
    const raw = await adapter.get(indexKey)
    return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : []
  }
  const read = async (id: string): Promise<LogRecord<unknown> | undefined> => {
    const raw = await adapter.get(keyOf(id))
    return isRecord(raw) ? structuredClone(raw) : undefined
  }
  function locked<T>(work: () => Promise<T>): Promise<T> {
    const run = (queues.get(adapter) ?? Promise.resolve()).then(work)
    queues.set(adapter, run.then(() => undefined, () => undefined))
    return run
  }
  return {
    get: read,
    put: (record) => locked(async () => {
      let ids = await index()
      const isNew = !ids.includes(record.actionId)
      await adapter.set(keyOf(record.actionId), structuredClone(record), 'overwrite')
      if (!isNew) return
      ids.push(record.actionId)
      try {
        await adapter.set(indexKey, ids, 'overwrite')
      } catch (e) {
        await adapter.delete(keyOf(record.actionId)).catch(() => undefined)
        throw e
      }
      // Pruning is tidying: it must not stop the change that is about to happen.
      try {
        for (const id of ids.slice(0, -1)) {
          if (ids.length <= retain) break
          if ((await read(id))?.status === 'applying') continue
          await adapter.delete(keyOf(id))
          ids = ids.filter((x) => x !== id)
          await adapter.set(indexKey, ids, 'overwrite')
        }
      } catch { /* tried again at the next put */ }
    }),
    async list() {
      const records = await Promise.all((await index()).map(read))
      return records.filter((r): r is LogRecord<unknown> => r !== undefined)
    },
    remove: (id) => locked(async () => {
      await adapter.delete(keyOf(id))
      await adapter.set(indexKey, (await index()).filter((x) => x !== id), 'overwrite')
    }),
    clear: () => locked(async () => {
      for (const id of await index()) await adapter.delete(keyOf(id))
      await adapter.delete(indexKey)
    }),
  }
}

export interface ChangePreview<S> {
  rows: { id: string; before: S | null; after: S | null; locator?: unknown }[]
  unchanged: string[]
  missing: string[]
  overCeiling: boolean
  needsConfirmation: boolean
}

export type ChangeResult<S> =
  | { status: 'applied' | 'partial'; record: LogRecord<S>; failed: { id: string; reason: string }[] }
  | { status: 'nothing' | 'needs_confirmation' | 'over_ceiling' }
  | { status: 'failed'; error: string }

export type UndoRefusal = 'not_found' | 'already_undone' | 'in_progress' | 'unsettled'

export interface UndoPreview<S> {
  label?: string
  restorable: ChangeEntry<S>[]
  conflicts: { id: string; reason: 'changed_since' | 'not_found' | 'failed' }[]
  /** Restorable ids for which a change since cannot be detected. */
  unchecked: string[]
  refused?: UndoRefusal
}

export interface UndoOutcome {
  restored: string[]
  conflicts: { id: string; reason: 'changed_since' | 'not_found' | 'failed' }[]
  refused?: UndoRefusal
}

export interface ChangeLog<S> {
  preview(wanted: { id: string; next(before: S | null): S | null; locator?: unknown }[]): Promise<ChangePreview<S>>
  apply(preview: ChangePreview<S>, opts: { label: string; confirmed?: boolean }): Promise<ChangeResult<S>>
  /** Logs effects done elsewhere (a shell command). Throws if they cannot be logged. */
  record(entries: ChangeEntry<S>[], label: string, notUndoable?: { id: string; reason: string }[]): Promise<LogRecord<S>>
  previewUndo(actionId: string): Promise<UndoPreview<S>>
  undo(actionId: string): Promise<UndoOutcome>
  /** Newest first. */
  list(): Promise<LogRecord<S>[]>
  /** The newest action with something left to undo and no undo tried yet. */
  latestUndoable(): Promise<LogRecord<S> | undefined>
}

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e))

export function createChangeLog<S>(o: {
  kind: string
  subject: Subject<S>
  store: ChangeLogStore
  ceiling?: number
  now?: () => number
  newId?: () => string
  /**
   * How old another instance's unfinished record must be before it is taken to be abandoned and settled (default 10
   * minutes). Until then it is left as written, because that instance may still be applying it.
   */
  abandonedAfterMs?: number
}): ChangeLog<S> {
  const abandonedAfterMs = o.abandonedAfterMs ?? 600_000
  const { subject, store } = o
  const now = o.now ?? Date.now
  const newId = o.newId ?? (() => globalThis.crypto.randomUUID())
  const applying = new Set<string>()
  const undoing = new Set<string>()
  let queue: Promise<unknown> = Promise.resolve()
  /** Effects run one at a time, so each one checks the state the last one left. */
  function serial<T>(work: () => Promise<T>): Promise<T> {
    const run = queue.then(work)
    queue = run.then(() => undefined, () => undefined)
    return run
  }
  const over = (n: number): boolean => o.ceiling !== undefined && n > o.ceiling
  const at = (): string => new Date(now()).toISOString()
  /** `undefined`: could not be read. */
  const look = async (id: string, locator: unknown): Promise<{ state: S | null } | undefined> => {
    try {
      return { state: await subject.read(id, locator) }
    } catch {
      return undefined
    }
  }

  async function raw(actionId: string): Promise<LogRecord<S> | undefined> {
    const record = (await store.get(actionId)) as LogRecord<S> | undefined
    return record?.kind === o.kind ? record : undefined
  }

  /** Order numbers of this instance's records, for a store whose stored shape has no room for them. */
  const made = new Map<string, number>()
  const seqOf = (r: LogRecord<S>): number => r.seq ?? made.get(r.actionId) ?? 0
  /** Takes the next number for a record: after the wait, in one step, so two records made at once get different ones. */
  async function claimSeq(actionId: string): Promise<number> {
    const stored = await store.list().catch(() => [])
    const seq = Math.max(0, ...(stored as LogRecord<S>[]).map(seqOf), ...made.values()) + 1
    made.set(actionId, seq)
    return seq
  }
  const fresh = (record: LogRecord<S>): boolean => Math.abs(now() - Date.parse(record.at)) < abandonedAfterMs

  /** A record left `applying` by a process that ended is settled from the current state. Undefined: nothing had happened. */
  async function settleNow(record: LogRecord<S>): Promise<LogRecord<S> | undefined> {
    // Recent: another instance may be in the middle of it. Nothing is written over its record.
    if (fresh(record)) {
      for (const e of record.entries) {
        const seen = await look(e.id, e.locator)
        if (!seen || e.unchecked || !subject.same(seen.state, e.after)) return record
      }
      // every change is there: it can be listed and undone as applied
      return { ...record, status: 'applied' }
    }
    const kept: ChangeEntry<S>[] = []
    const lost = [...record.notUndoable]
    let dropped = false
    for (const e of record.entries) {
      const seen = await look(e.id, e.locator)
      if (!seen) return record // cannot verify: left as it is
      if (!e.unchecked && subject.same(seen.state, e.after)) kept.push(e)
      else if (subject.same(seen.state, e.before)) dropped = true
      else lost.push({ id: e.id, reason: 'interrupted, and it matches neither the state before nor the state intended' })
    }
    if (kept.length === 0 && lost.length === 0) {
      await store.remove(record.actionId)
      return undefined
    }
    const settled: LogRecord<S> = { ...record, entries: kept, notUndoable: lost, status: lost.length || dropped ? 'partial' : 'applied' }
    await store.put(settled)
    return settled
  }

  /** Call inside `serial`. */
  async function loadSettled(actionId: string): Promise<LogRecord<S> | undefined> {
    const record = await raw(actionId)
    return record?.status === 'applying' ? settleNow(record) : record
  }

  async function list(): Promise<LogRecord<S>[]> {
    const all = ((await store.list()) as LogRecord<S>[]).filter((r) => r.kind === o.kind)
    const out: LogRecord<S>[] = []
    for (const record of all) {
      if (record.status !== 'applying' || applying.has(record.actionId)) out.push(record)
      else {
        const settled = await serial(() => loadSettled(record.actionId))
        if (settled) out.push(settled)
      }
    }
    return out.reverse().sort((a, b) => seqOf(b) - seqOf(a) || b.at.localeCompare(a.at))
  }

  async function planUndo(record: LogRecord<S>): Promise<{ restorable: { entry: ChangeEntry<S>; current: S | null }[]; conflicts: UndoOutcome['conflicts'] }> {
    const restorable: { entry: ChangeEntry<S>; current: S | null }[] = []
    const conflicts: UndoOutcome['conflicts'] = []
    for (const entry of record.entries) {
      if (entry.restored) continue
      const seen = await look(entry.id, entry.locator)
      if (!seen) conflicts.push({ id: entry.id, reason: 'failed' })
      // Already as it was before: nothing to overwrite (an undo that was cut short ends up here).
      else if (entry.unchecked || subject.same(seen.state, entry.before) || subject.same(seen.state, entry.after)) restorable.push({ entry, current: seen.state })
      else conflicts.push({ id: entry.id, reason: seen.state === null ? 'not_found' : 'changed_since' })
    }
    return { restorable, conflicts }
  }

  const refusal = (record: LogRecord<S> | undefined): UndoRefusal | undefined =>
    !record ? 'not_found' : record.status === 'undone' ? 'already_undone' : record.status === 'applying' ? 'unsettled' : undefined

  return {
    list,
    async latestUndoable() {
      for (const r of await list()) {
        // The newest action is still under way somewhere: an older one is not "the last".
        if (r.status === 'applying' && fresh(r)) return undefined
        if ((r.status === 'applied' || r.status === 'partial') && r.entries.some((e) => !e.restored)) return r
      }
      return undefined
    },

    async preview(wanted) {
      const out: ChangePreview<S> = { rows: [], unchanged: [], missing: [], overCeiling: false, needsConfirmation: false }
      const seen = new Set<string>()
      for (const w of wanted) {
        if (seen.has(w.id)) continue
        seen.add(w.id)
        const before = await subject.read(w.id, w.locator)
        const after = w.next(before === null ? null : structuredClone(before))
        if (before === null && after === null) out.missing.push(w.id)
        else if (subject.same(before, after)) out.unchanged.push(w.id)
        else out.rows.push({ id: w.id, before, after, ...(w.locator !== undefined ? { locator: w.locator } : {}) })
      }
      out.overCeiling = over(out.rows.length)
      out.needsConfirmation = out.rows.length > 1
      return out
    },

    apply(preview, opts) {
      const rows = structuredClone(preview.rows)
      return serial(async (): Promise<ChangeResult<S>> => {
        if (rows.length === 0) return { status: 'nothing' }
        if (over(rows.length)) return { status: 'over_ceiling' }
        if (rows.length > 1 && !opts.confirmed) return { status: 'needs_confirmation' }
        const failed: { id: string; reason: string }[] = []
        const live: ChangePreview<S>['rows'] = []
        for (const row of rows) {
          const seen = await look(row.id, row.locator)
          if (!seen) failed.push({ id: row.id, reason: 'could not be read' })
          else if (subject.same(seen.state, row.before)) live.push(row)
          else if (!subject.same(seen.state, row.after)) failed.push({ id: row.id, reason: 'changed since the preview' })
        }
        if (live.length === 0) return failed.length ? { status: 'failed', error: failed.map((f) => `${f.id}: ${f.reason}`).join('; ') } : { status: 'nothing' }

        const entriesBefore: ChangeEntry<S>[] = []
        const modes = new Map<string, number>()
        for (const r of live) {
          const mode = r.after === null ? await subject.modeOf?.(r.id, r.locator).catch(() => undefined) : undefined
          if (mode !== undefined) modes.set(r.id, mode)
          entriesBefore.push({ ...r, ...(mode !== undefined ? { mode } : {}) })
        }
        const actionId = newId()
        const record: LogRecord<S> = { actionId, kind: o.kind, label: opts.label, at: at(), seq: await claimSeq(actionId), status: 'applying', entries: entriesBefore, notUndoable: [] }
        applying.add(record.actionId)
        try {
          try {
            await store.put(record)
          } catch (e) {
            return { status: 'failed', error: `Nothing was changed: the change could not be logged (${message(e)})` }
          }
          let results: Awaited<ReturnType<Subject<S>['write']>> = []
          let thrown: string | undefined
          try {
            results = await subject.write(live.map((r) => ({ id: r.id, to: r.after, from: r.before, ...(r.locator !== undefined ? { locator: r.locator } : {}) })))
          } catch (e) {
            thrown = message(e)
          }
          const entries: ChangeEntry<S>[] = []
          for (const row of live) {
            const result = results.find((r) => r.id === row.id)
            // Left alone by the writer: not part of this action, so an undo must not touch it.
            if (result?.untouched) {
              failed.push({ id: row.id, reason: 'changed since the preview' })
              continue
            }
            const error = result?.error ?? thrown ?? (result ? undefined : 'no result was reported')
            const id = result?.newId ?? row.id
            const locator = result?.locator ?? row.locator
            const mode = modes.get(row.id)
            const entry = (after: S | null): ChangeEntry<S> => ({ id, before: row.before, after, ...(locator !== undefined ? { locator } : {}), ...(mode !== undefined ? { mode } : {}) })
            const seen = await look(id, locator)
            if (error !== undefined && seen && subject.same(seen.state, row.after)) entries.push(entry(row.after)) // it did happen
            else if (error !== undefined) {
              failed.push({ id: row.id, reason: error })
              if (!seen) entries.push(entry(row.after))
              else if (!subject.same(seen.state, row.before)) entries.push(entry(seen.state))
            } else {
              // What is there now, unless it has not caught up yet.
              const caughtUp = seen && seen.state !== null && !subject.same(seen.state, row.before)
              entries.push(entry(caughtUp ? seen.state : row.after))
            }
          }
          if (entries.length === 0) {
            await store.remove(record.actionId).catch(() => undefined)
            return { status: 'failed', error: failed.map((f) => `${f.id}: ${f.reason}`).join('; ') }
          }
          const done: LogRecord<S> = { ...record, entries, status: failed.length ? 'partial' : 'applied' }
          // If this fails the `applying` record stays and is settled later.
          await store.put(done).catch(() => undefined)
          return { status: done.status as 'applied' | 'partial', record: done, failed }
        } finally {
          applying.delete(record.actionId)
        }
      })
    },

    async record(entries, label, notUndoable = []) {
      const actionId = newId()
      const copied = { entries: structuredClone(entries), notUndoable: structuredClone(notUndoable) }
      const record: LogRecord<S> = { actionId, kind: o.kind, label, at: at(), seq: await claimSeq(actionId), status: 'applied', ...copied }
      await store.put(record)
      return record
    },

    async previewUndo(actionId) {
      const none: UndoPreview<S> = { restorable: [], conflicts: [], unchecked: [] }
      if (applying.has(actionId) || undoing.has(actionId)) return { ...none, refused: 'in_progress' }
      return serial(async () => {
        const record = await loadSettled(actionId)
        const refused = refusal(record)
        if (refused || !record) return { ...none, refused: refused ?? 'not_found' }
        const plan = await planUndo(record)
        const restorable = plan.restorable.map((r) => r.entry)
        return { label: record.label, restorable, conflicts: plan.conflicts, unchecked: restorable.filter((e) => e.unchecked).map((e) => e.id) }
      })
    },

    async undo(actionId) {
      if (applying.has(actionId) || undoing.has(actionId)) return { restored: [], conflicts: [], refused: 'in_progress' }
      undoing.add(actionId)
      try {
        return await serial(async (): Promise<UndoOutcome> => {
          const record = await loadSettled(actionId)
          const refused = refusal(record)
          if (refused || !record) return { restored: [], conflicts: [], refused: refused ?? 'not_found' }
          const { restorable, conflicts } = await planUndo(record)
          const restored: string[] = []
          const done = (entry: ChangeEntry<S>): void => { entry.restored = true; restored.push(entry.id) }
          const toWrite: ChangeEntry<S>[] = []
          for (const { entry, current } of restorable) {
            if (subject.same(current, entry.before)) done(entry)
            else toWrite.push(entry)
          }
          if (toWrite.length > 0) {
            let results: Awaited<ReturnType<Subject<S>['write']>> = []
            let thrown = false
            try {
              const current = new Map(restorable.map((r) => [r.entry, r.current]))
              results = await subject.write(toWrite.map((e) => ({ id: e.id, to: e.before, from: current.get(e), ...(e.locator !== undefined ? { locator: e.locator } : {}), ...(e.mode !== undefined ? { mode: e.mode } : {}) })))
            } catch {
              thrown = true
            }
            for (const entry of toWrite) {
              const result = results.find((r) => r.id === entry.id)
              if (result?.untouched) {
                conflicts.push({ id: entry.id, reason: 'changed_since' })
                continue
              }
              if (result?.newId !== undefined) entry.id = result.newId
              if (result?.locator !== undefined) entry.locator = result.locator
              if (!thrown && result && result.error === undefined) {
                done(entry)
                continue
              }
              const seen = await look(entry.id, entry.locator)
              if (seen && subject.same(seen.state, entry.before)) {
                done(entry)
                continue
              }
              if (seen && subject.halfway?.(seen.state, entry.after, entry.before)) entry.after = seen.state
              conflicts.push({ id: entry.id, reason: 'failed' })
            }
          }
          if (restored.length > 0 || toWrite.length > 0) {
            const status = record.entries.every((e) => e.restored) ? 'undone' as const : record.entries.some((e) => e.restored) ? 'partly_undone' as const : record.status
            // A lost update is harmless: the next undo finds these items already restored.
            await store.put({ ...record, status }).catch(() => undefined)
          }
          return { restored, conflicts }
        })
      } finally {
        undoing.delete(actionId)
      }
    },
  }
}

/** A logged action's undo as an approval kind: checked when staged, bound to the states shown, and checked again when applied. */
export function undoKind<S>(log: ChangeLog<S>): ActionKind<{ actionId: string }, UndoOutcome> {
  return {
    parse(raw) {
      const actionId = (raw as { actionId?: unknown } | null)?.actionId
      if (typeof actionId !== 'string') throw new Error('"actionId" must be a string')
      return { actionId }
    },
    lockKey: ({ actionId }) => `undo:${actionId}`,
    async preview({ actionId }) {
      const p = await log.previewUndo(actionId)
      if (p.refused) throw new Error(`Cannot undo ${actionId}: ${p.refused.replace('_', ' ')}`)
      const states = JSON.parse(JSON.stringify(p.restorable.map((e) => [e.id, e.before, e.after]))) as unknown
      const warnings = [
        ...p.conflicts.map((c) => `${c.id} will be left alone: ${c.reason === 'changed_since' ? 'it changed since' : c.reason === 'not_found' ? 'it no longer exists' : 'it cannot be read'}`),
        ...p.unchecked.map((id) => `${id}: cannot check whether this changed since`),
      ]
      return {
        basis: { actionId, states: await sha256Hex(canonicalJson(states)), conflicts: p.conflicts },
        shown: {
          summary: `Undo: ${p.label ?? actionId}`,
          details: p.restorable.map((e) => `${e.before === null ? 'remove' : 'restore'} ${e.id}`).join('\n'),
          ...(warnings.length ? { warnings } : {}),
          reversible: false,
        },
      }
    },
    async apply({ actionId }) {
      const out = await log.undo(actionId)
      if (out.restored.length === 0) {
        if (out.conflicts.some((c) => c.reason === 'failed')) throw new Error('The undo failed part way.')
        throw new NotAppliedError(out.refused ? `Cannot undo: ${out.refused}` : 'Nothing could be restored.')
      }
      return out
    },
  }
}

export type WholeStepResult<S> =
  | { status: 'done'; record: LogRecord<S> }
  /** There is no action to undo or redo. */
  | { status: 'nothing' }
  /** An item changed since, so nothing was written. */
  | { status: 'changed' }
  | { status: 'failed'; reason?: string }

/** Undoes the newest action, all of it or none: `undo` alone restores the items it can and leaves the rest. */
export async function undoLatestWhole<S>(log: ChangeLog<S>): Promise<WholeStepResult<S>> {
  const last = await log.latestUndoable()
  if (!last) return { status: 'nothing' }
  const check = await log.previewUndo(last.actionId)
  if (check.refused || check.conflicts.length > 0) return { status: 'changed' }
  const outcome = await log.undo(last.actionId)
  if (outcome.refused || outcome.conflicts.length > 0) return { status: 'failed' }
  return { status: 'done', record: last }
}

/**
 * Makes an undone action again, as a new logged action with the same label. Only when every item is still as that action found it,
 * compared as canonical JSON; otherwise nothing is written. Which actions can be redone, and in what order, is the caller's to keep.
 */
export async function redoRecorded<S>(log: ChangeLog<S>, record: LogRecord<S> | undefined): Promise<WholeStepResult<S>> {
  if (!record) return { status: 'nothing' }
  const preview = await log.preview(record.entries.map((e) => ({ id: e.id, next: () => e.after, ...(e.locator !== undefined && { locator: e.locator }) })))
  const now = new Map(preview.rows.map((r) => [r.id, r.before]))
  const same = (e: ChangeEntry<S>) => now.has(e.id) && canonicalJson(now.get(e.id) ?? null) === canonicalJson(e.before)
  if (!record.entries.every(same)) return { status: 'changed' }
  const result = await log.apply(preview, { label: record.label, confirmed: true })
  if (result.status === 'applied') return { status: 'done', record: result.record }
  if (result.status === 'failed') return { status: 'failed', reason: result.error }
  if (result.status === 'partial') return { status: 'failed', reason: result.failed.map((f) => `${f.id}: ${f.reason}`).join('; ') }
  return { status: 'failed' }
}
