/**
 * Part: giving stored ids of an old form the new form, inside one format version. A record kept `wc3` (a number that repeated from text to
 * text); it is now `wc3@<text id>`. The rule names the list, the old prefix and how the new id is built, and which other lists refer to the
 * ids (a field that holds ids). Meant to run as a `settle` step of `defineFormat` (the format version does not change). Pure and safe to run
 * again: an id already in the new form is left as it is, and a result with nothing renamed is the same object it was given.
 */

export interface IdMigrationRule {
  /** The list in the metadata whose items carry the ids (`comments`). */
  list: string
  /** The old ids are this prefix and a number (`wc`). */
  prefix: string
  /** The new id, from the number and the id of the text that holds the list. */
  make: (n: number, textId: string) => string
  /** Fields of other lists (or of this one) that hold ids of this list: they are rewritten to follow. */
  follow?: readonly { list: string; field: string }[]
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

export function migrateIds<M extends { id: string }>(meta: M, rule: IdMigrationRule): M {
  const items = (meta as Record<string, unknown>)[rule.list]
  if (!Array.isArray(items)) return meta
  const old = new RegExp(`^${rule.prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\d+$`)
  const renamed = new Map<string, string>()
  for (const item of items) if (isRecord(item) && typeof item.id === 'string' && old.test(item.id)) renamed.set(item.id, rule.make(Number(item.id.slice(rule.prefix.length)), meta.id))
  // A new id that is already taken (cannot happen with ids made by the app) keeps the old one rather than merging two records.
  const taken = new Set(items.map((i) => (isRecord(i) ? i.id : undefined)))
  for (const [from, to] of [...renamed]) if (taken.has(to)) renamed.delete(from)
  if (renamed.size === 0) return meta
  const to = (id: string): string => renamed.get(id) ?? id
  const out: Record<string, unknown> = { ...meta }
  const rewrite = (list: string, change: (item: Record<string, unknown>) => Record<string, unknown>): void => {
    const current = out[list]
    if (Array.isArray(current)) out[list] = current.map((item) => (isRecord(item) ? change(item) : item))
  }
  rewrite(rule.list, (item) => ({ ...item, id: to(item.id as string) }))
  for (const f of rule.follow ?? []) rewrite(f.list, (item) => (Array.isArray(item[f.field]) ? { ...item, [f.field]: (item[f.field] as string[]).map(to) } : item))
  return out as M
}
