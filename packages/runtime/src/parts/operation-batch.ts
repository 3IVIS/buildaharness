// Several typed operations on a collection, applied all or none against a revision (README.md, "Operation batch"). The writing,
// logging and undo are the change log's; this adds whole-batch validation, the revision and the roll back.
import { canonicalJson, sha256Hex } from './canonical'
import type { ChangeLog, ChangePreview, LogRecord, UndoOutcome } from './change-log'
import { createKeyedQueue } from './keyed-queue'

export interface BatchSnapshot<S> {
  items: { id: string; state: S }[]
  /** The app's own revision. Left out: a hash of the items. */
  revision?: string
}

/** The collection as the batch will leave it. An operation edits it through these; the states given are copies. */
export interface BatchDraft<S> {
  get(id: string): S | undefined
  set(id: string, state: S): void
  delete(id: string): void
  ids(): string[]
}

export type BatchReader<S> = () => Promise<BatchSnapshot<S>>

export interface OperationRules<S, Op> {
  /** Applies one operation to the draft. A string is the reason it cannot be applied. */
  apply(draft: BatchDraft<S>, op: Op): string | undefined | void
  /** Checks the collection after all operations; each string is a reason to reject the batch. */
  validate?(draft: BatchDraft<S>): string[]
}

/** `index` is the operation's position; absent for a reason about the whole result. */
export interface BatchReason { index?: number; reason: string }

export type BatchPreview<S> =
  | { status: 'ready'; revision: string; changes: ChangePreview<S> }
  | { status: 'stale'; revision: string }
  | { status: 'rejected'; revision: string; reasons: BatchReason[] }

export type BatchResult<S> =
  | { status: 'applied'; record: LogRecord<S> }
  | { status: 'nothing' | 'stale' | 'needs_confirmation' | 'over_ceiling' }
  /** A write failed. What had been written was undone; `left` is what could not be, still logged under `actionId`. */
  | { status: 'failed'; error: string; left?: string[]; actionId?: string }

export interface OperationBatch<S, Op> {
  revision(): Promise<string>
  /** `baseRevision`: the revision the operations were written against. */
  preview(ops: readonly Op[], opts?: { baseRevision?: string }): Promise<BatchPreview<S>>
  apply(preview: BatchPreview<S>, opts: { label: string; confirmed?: boolean }): Promise<BatchResult<S>>
  /** All or none: if any item changed since, nothing is restored and the conflicts say which. */
  undo(actionId: string): Promise<UndoOutcome>
}

export type AppliedOperations<S> =
  | { ok: true; items: { id: string; state: S }[]; touched: string[]; changed: boolean }
  | { ok: false; reasons: BatchReason[] }

/** The same rules run on items in memory, all or none, with nothing written. `changed`: something set differs from what was there. */
export function applyOperations<S, Op>(items: readonly { id: string; state: S }[], ops: readonly Op[], rules: OperationRules<S, Op>): AppliedOperations<S> {
  const draft = new Map<string, S>(items.map((i) => [i.id, structuredClone(i.state)]))
  const touched = new Set<string>()
  let changed = false
  const view: BatchDraft<S> = {
    get: (id) => structuredClone(draft.get(id)),
    set: (id, state) => {
      if (JSON.stringify(draft.get(id)) !== JSON.stringify(state)) changed = true
      touched.add(id)
      draft.set(id, structuredClone(state))
    },
    delete: (id) => {
      touched.add(id)
      if (draft.delete(id)) changed = true
    },
    ids: () => [...draft.keys()],
  }
  // Every operation is tried, so all the reasons come back at once.
  const reasons: BatchReason[] = []
  ops.forEach((op, index) => {
    try {
      const reason = rules.apply(view, structuredClone(op))
      if (typeof reason === 'string') reasons.push({ index, reason })
    } catch (e) {
      reasons.push({ index, reason: e instanceof Error ? e.message : String(e) })
    }
  })
  if (reasons.length === 0) for (const reason of rules.validate?.(view) ?? []) reasons.push({ reason })
  if (reasons.length > 0) return { ok: false, reasons }
  return { ok: true, items: [...draft].map(([id, state]) => ({ id, state })), touched: [...touched], changed }
}

export function createOperationBatch<S, Op>(o: {
  /** Its subject must read and write the same items `read` returns. */
  log: ChangeLog<S>
  read: BatchReader<S>
  rules: OperationRules<S, Op>
}): OperationBatch<S, Op> {
  const queue = createKeyedQueue()
  const serial = <T>(work: () => Promise<T>): Promise<T> => queue.run('', work)

  async function snapshot(): Promise<{ revision: string; items: Map<string, S> }> {
    const read = await o.read()
    const items = new Map(read.items.map((i) => [i.id, i.state]))
    const revision = read.revision ?? (await sha256Hex(canonicalJson([...items.keys()].sort().map((id) => [id, items.get(id)]))))
    return { revision, items }
  }

  return {
    revision: async () => (await snapshot()).revision,

    async preview(ops, opts = {}) {
      const { revision, items } = await snapshot()
      if (opts.baseRevision !== undefined && opts.baseRevision !== revision) return { status: 'stale', revision }

      const result = applyOperations([...items].map(([id, state]) => ({ id, state })), ops, o.rules)
      if (!result.ok) return { status: 'rejected', revision, reasons: result.reasons }
      const draft = new Map(result.items.map((i) => [i.id, i.state]))

      const changes = await o.log.preview(result.touched.map((id) => ({ id, next: () => draft.get(id) ?? null })))
      // An item created and removed again within the batch is no change.
      changes.missing = []
      return { status: 'ready', revision, changes }
    },

    apply(preview, opts) {
      return serial(async (): Promise<BatchResult<S>> => {
        if (preview.status !== 'ready') return { status: preview.status === 'stale' ? 'stale' : 'nothing' }
        if ((await snapshot()).revision !== preview.revision) return { status: 'stale' }
        const result = await o.log.apply(preview.changes, opts)
        if (result.status === 'applied') return { status: 'applied', record: result.record }
        if (result.status === 'failed') return { status: 'failed', error: result.error }
        if (result.status !== 'partial') return { status: result.status }
        const error = result.failed.map((f) => `${f.id}: ${f.reason}`).join('; ')
        const { actionId, entries } = result.record
        const restored = new Set((await o.log.undo(actionId)).restored)
        const left = entries.map((e) => e.id).filter((id) => !restored.has(id))
        return left.length ? { status: 'failed', error, left, actionId } : { status: 'failed', error }
      })
    },

    undo(actionId) {
      return serial(async (): Promise<UndoOutcome> => {
        const check = await o.log.previewUndo(actionId)
        if (check.refused) return { restored: [], conflicts: [], refused: check.refused }
        if (check.conflicts.length > 0) return { restored: [], conflicts: check.conflicts }
        return o.log.undo(actionId)
      })
    },
  }
}

/** A value an operation would write that only the person may supply, such as an address. */
export interface GivenValue {
  /** What to call it in the reason. */
  what: string
  value: string
  /** The form compared, without regard to case; the value itself when absent. */
  compare?: string
}

/**
 * The same rules, refusing an operation that writes a value which is neither in the person's own words nor already
 * there. `said` must hold only what the person wrote, never outside text or an earlier reply. A plain substring
 * comparison of values, not a reading of meaning.
 */
export function onlyGivenValues<S, Op>(
  rules: OperationRules<S, Op>,
  options: { said: string; known: readonly string[]; values: (op: Op) => readonly GivenValue[] },
): OperationRules<S, Op> {
  const said = options.said.toLowerCase()
  const known = new Set(options.known.map((k) => k.toLowerCase()))
  return {
    ...rules,
    apply(draft, op) {
      for (const { what, value, compare = value } of options.values(op)) {
        const wanted = compare.toLowerCase()
        if (!known.has(wanted) && !said.includes(wanted)) return `the person did not give the ${what} ${value}: ask for it instead of guessing`
      }
      return rules.apply(draft, op)
    },
  }
}
