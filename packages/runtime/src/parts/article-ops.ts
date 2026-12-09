// Operations that read a record by id, compute a change from it and (usually) save it: declared as a table of functions of the loaded record
// and turned into methods of `(id, ...args)`. The table says what each operation computes; the loading, the saving and the order (load, compute,
// save only when the operation says so, give the result) are written once. Shared part (parts.article_ops). Pure: no node:* and no DOM imports.

/** What an operation computed: the result to give, and the record to save first (absent: nothing is saved). */
export interface OpOutcome<B, R> {
  save?: B
  result: R
}

/** The record store the methods run over. */
export interface RecordOpsPort<B> {
  /** Loads the record; throws when there is none. */
  get(id: string): Promise<B>
  save(id: string, record: B): Promise<void>
}

/** One operation: the loaded record and the operation's own arguments in, the outcome out (it may be asynchronous and may throw). */
export type RecordOp<B, A extends unknown[], R> = (record: B, ...args: A) => OpOutcome<B, R> | Promise<OpOutcome<B, R>>

/** The methods of a table: each takes the record id first, then the operation's arguments, and gives the result. */
export type RecordOps<B, T> = {
  [K in keyof T]: T[K] extends (record: B, ...args: infer A) => infer O ? (id: string, ...args: A) => Promise<Awaited<O> extends { result: infer R } ? R : never> : never
}

/** An outcome that saves `record` and gives `result`. */
export function saves<B, R>(record: B, result: R): OpOutcome<B, R> {
  return { save: record, result }
}

/** An outcome that saves nothing and gives `result`. */
export function gives<R>(result: R): { result: R } {
  return { result }
}

/** Builds the methods of a table over a record store. */
export function createRecordOps<B, T extends { [name: string]: (record: B, ...args: never[]) => OpOutcome<B, unknown> | Promise<OpOutcome<B, unknown>> }>(port: RecordOpsPort<B>, table: T): RecordOps<B, T> {
  const methods: Record<string, unknown> = {}
  for (const [name, op] of Object.entries(table)) {
    methods[name] = async (id: string, ...args: unknown[]): Promise<unknown> => {
      const record = await port.get(id)
      const outcome = await (op as (record: B, ...a: unknown[]) => OpOutcome<B, unknown> | Promise<OpOutcome<B, unknown>>)(record, ...args)
      if (outcome.save !== undefined) await port.save(id, outcome.save)
      return outcome.result
    }
  }
  return methods as RecordOps<B, T>
}

// ----------------------------------------------------------------------------- functions written by hand, for any record

/**
 * The entry a hand-written function makes in a table over the record `B`: the function's own arguments and result, with `B` where the function is
 * generic in the record (`<R extends Article>(record: R, ...) => OpOutcome<R, X>`). The type is read from the function, so nothing is declared twice.
 */
export type OpOf<B, F> = F extends (record: never, ...args: infer A) => infer O
  ? (record: B, ...args: A) => OpOutcome<B, Awaited<O> extends OpOutcome<any, infer R> ? R : never> | Promise<OpOutcome<B, Awaited<O> extends OpOutcome<any, infer R> ? R : never>>
  : never

/** Puts a hand-written function, generic in the record, in a table over `B`: `moduleOp<B>()(fn)`. Changes nothing at run time. */
export function moduleOp<B>(): <F extends (record: never, ...args: never[]) => unknown>(fn: F) => OpOf<B, F> {
  return (fn) => fn as never
}

/**
 * The outcome of a change that checks itself: when `r` is not ok it is given as the result and nothing is saved; when ok, the record with `path`
 * replaced is saved (by default the `meta` field of `r`; `value` says otherwise) and `result` (default `{ ok: true }`) is given.
 */
export function checkedChange<B, X extends { ok: boolean }, S = { ok: true }>(
  record: B,
  path: RecordPath,
  r: X,
  take: { value?: (ok: Extract<X, { ok: true }>) => unknown; result?: (ok: Extract<X, { ok: true }>) => S } = {},
): OpOutcome<B, Exclude<X, { ok: true }> | S> {
  if (!r.ok) return gives(r as Exclude<X, { ok: true }>) as OpOutcome<B, Exclude<X, { ok: true }> | S>
  const ok = r as Extract<X, { ok: true }>
  return saves(writePath(record, path, take.value ? take.value(ok) : (r as Record<string, unknown>)[path[path.length - 1]!]), (take.result ? take.result(ok) : { ok: true }) as S)
}

// ----------------------------------------------------------------------------- operations declared as data

/** Where in the record something lives: a list of keys from the record down (`['meta', 'comments']`). */
export type RecordPath = readonly string[]

/**
 * Where one field's value comes from: the operation's argument at `arg` (`blankIsUndefined` trims a text to undefined when blank; `orItem` falls back to the
 * item's own field when the argument is undefined), a fixed `value`, `unset` (undefined, which is not a JSON value), the time now, the item's own field, the item's field looked up in a small map (itself when
 * not in the map), or an object of such sources.
 */
export type FieldSource =
  | { arg: number; blankIsUndefined?: boolean; orItem?: string }
  | { value: unknown }
  | { unset: true }
  | { now: true }
  | { item: string }
  | { mapItem: string; map: Record<string, unknown> }
  | { object: Record<string, FieldSource> }

/**
 * An operation written as data. `set_field` puts the operation's argument at a path of the record; `patch_item` finds the item whose `id` is the
 * operation's first argument in the list at a path and changes the named fields; with `missing` it throws that text (`{id}` replaced) when there is no
 * such item, without it nothing changes then. `remove_item` takes the item with that id out of the list (a missing list counts as empty), and with `refs`
 * also takes the id out of the list of ids each remaining item keeps in that field. These three save and give no result. `pick_index` gives the entry at
 * the index that is the first argument (saving nothing) and throws `missing` (`{index}` replaced) when there is none.
 */
export type DeclaredRecordOp =
  | { kind: 'set_field'; path: RecordPath; arg: number }
  | { kind: 'patch_item'; list: RecordPath; set: Record<string, FieldSource>; missing?: string }
  | { kind: 'remove_item'; list: RecordPath; refs?: string }
  | { kind: 'pick_index'; list: RecordPath; missing: string }

/** What the declared operations need from outside: the clock. */
export interface DeclaredOpContext {
  now?: () => string
}

function readPath(root: unknown, path: RecordPath): unknown {
  let at = root as Record<string, unknown>
  for (const key of path) at = at[key] as Record<string, unknown>
  return at
}

/** A copy of `root` with the value at `path` replaced; everything off the path is shared, not copied. */
function writePath<B>(root: B, path: RecordPath, value: unknown): B {
  if (path.length === 0) return value as B
  const [head, ...rest] = path
  const node = root as Record<string, unknown>
  return { ...node, [head]: writePath(node[head], rest, value) } as B
}

function fieldValue(source: FieldSource, args: unknown[], item: Record<string, unknown>, ctx: DeclaredOpContext): unknown {
  if ('value' in source) return source.value
  if ('unset' in source) return undefined
  if ('now' in source) return (ctx.now ?? (() => new Date().toISOString()))()
  if ('item' in source) return item[source.item]
  if ('mapItem' in source) {
    const at = item[source.mapItem] as string
    return Object.prototype.hasOwnProperty.call(source.map, at) ? source.map[at] : at
  }
  if ('object' in source) return Object.fromEntries(Object.entries(source.object).map(([k, v]) => [k, fieldValue(v, args, item, ctx)]))
  const raw = args[source.arg]
  if (source.blankIsUndefined && typeof raw === 'string') return raw.trim() || undefined
  if (raw === undefined && source.orItem !== undefined) return item[source.orItem]
  return raw
}

/** The operation a declaration stands for, to be put in a table for `createRecordOps`. */
export function declaredOp<B, A extends unknown[] = unknown[], R = undefined>(spec: DeclaredRecordOp, ctx: DeclaredOpContext = {}): (record: B, ...args: A) => OpOutcome<B, R> {
  return (record, ...args) => {
    if (spec.kind === 'set_field') return saves(writePath(record, spec.path, args[spec.arg]), undefined as R)
    const id = args[0]
    const list = ((readPath(record, spec.list) as { id: string }[] | undefined) ?? []) as Record<string, unknown>[]
    if (spec.kind === 'pick_index') {
      const at = list[id as number]
      if (!at) throw new Error(spec.missing.replace('{index}', String(id)))
      return gives(at as R) as OpOutcome<B, R>
    }
    if (spec.kind === 'remove_item') {
      const refs = spec.refs
      const next = list.filter((x) => x.id !== id).map((x) => (refs ? { ...x, [refs]: (x[refs] as string[]).filter((o) => o !== id) } : x))
      return saves(writePath(record, spec.list, next), undefined as R)
    }
    if (spec.missing !== undefined && !list.some((item) => item.id === id)) throw new Error(spec.missing.replace('{id}', String(id)))
    const next = list.map((item) => {
      if (item.id !== id) return item
      const patched: Record<string, unknown> = { ...item }
      for (const [field, source] of Object.entries(spec.set)) patched[field] = fieldValue(source, args, item, ctx)
      return patched
    })
    return saves(writePath(record, spec.list, next), undefined as R)
  }
}
