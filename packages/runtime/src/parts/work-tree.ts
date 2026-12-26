/**
 * Part: an ordered tree kept as a flat list of items, each with an id, a parent and a place among its siblings, generic over the app's item
 * type. Add, move, indent, outdent, remove with everything below, numbering and a roll-up of values from the leaves. A refusal is a result
 * with a code; the words are the app's. Pure: the list and its items are never changed, and an item that does not change is returned as is.
 */

/** What an item must have; the app's own type adds what it likes. */
export interface TreeItem {
  id: string
  /** Absent for a top-level item. */
  parentId?: string
  /** The place among the items with the same parent; every change numbers them 0, 1, 2 again. */
  order: number
}

export type TreeRefusal = 'no_such_item' | 'no_such_parent' | 'duplicate_id' | 'under_itself' | 'no_previous_sibling' | 'at_top_level'

export type TreeResult<T extends TreeItem> = { ok: true; items: T[] } | { ok: false; reason: TreeRefusal }

/** Where an item goes: under `parentId` (top level when absent), before the sibling now at `index` (at the end when absent). */
export interface TreePlace {
  parentId?: string
  index?: number
}

export interface TreeProblem {
  id: string
  problem: 'duplicate_id' | 'missing_parent' | 'circle'
}

/** The children of every parent, in order (equal orders keep their place in the list). */
function childMap<T extends TreeItem>(items: readonly T[]): Map<string | undefined, T[]> {
  const map = new Map<string | undefined, T[]>()
  for (const item of items) {
    const list = map.get(item.parentId)
    if (list) list.push(item)
    else map.set(item.parentId, [item])
  }
  for (const list of map.values()) list.sort((a, b) => a.order - b.order)
  return map
}

function walk<T extends TreeItem>(map: Map<string | undefined, T[]>, from: readonly T[]): { item: T; depth: number }[] {
  const out: { item: T; depth: number }[] = []
  const seen = new Set<string>()
  const stack = from.map((item) => ({ item, depth: 0 })).reverse()
  while (stack.length) {
    const next = stack.pop()!
    if (seen.has(next.item.id)) continue
    seen.add(next.item.id)
    out.push(next)
    const children = map.get(next.item.id) ?? []
    for (let i = children.length - 1; i >= 0; i--) stack.push({ item: children[i]!, depth: next.depth + 1 })
  }
  return out
}

/** The children of an item, in order; the top-level items when no parent is given. */
export function treeChildren<T extends TreeItem>(items: readonly T[], parentId?: string): T[] {
  return childMap(items).get(parentId) ?? []
}

/** `treeAncestors` for many items of one list: the list is read once. */
export function treeAncestry(items: readonly TreeItem[]): (id: string) => string[] {
  const byId = new Map(items.map((i) => [i.id, i]))
  return (id) => {
    const out: string[] = []
    const seen = new Set([id])
    let parent = byId.get(id)?.parentId
    while (parent !== undefined && byId.has(parent) && !seen.has(parent)) {
      out.push(parent)
      seen.add(parent)
      parent = byId.get(parent)!.parentId
    }
    return out
  }
}

/** The ids above an item, its parent first. */
export function treeAncestors(items: readonly TreeItem[], id: string): string[] {
  return treeAncestry(items)(id)
}

/** An item and everything below it, in reading order; empty when there is no such item. */
export function treeSubtree<T extends TreeItem>(items: readonly T[], id: string): T[] {
  const root = items.find((i) => i.id === id)
  return root ? walk(childMap(items), [root]).map((e) => e.item) : []
}

/** Every item reachable from the top, in reading order, with its depth (0 at the top). */
export function flattenTree<T extends TreeItem>(items: readonly T[]): { item: T; depth: number }[] {
  const map = childMap(items)
  return walk(map, map.get(undefined) ?? [])
}

/** The outline number of every item: "1", "1.1", "1.2", "2". */
export function numberTree(items: readonly TreeItem[]): Record<string, string> {
  const map = childMap(items)
  const numbers = new Map<string, string>()
  ;(map.get(undefined) ?? []).forEach((item, i) => numbers.set(item.id, `${i + 1}`))
  for (const { item } of walk(map, map.get(undefined) ?? [])) {
    ;(map.get(item.id) ?? []).forEach((child, i) => numbers.set(child.id, `${numbers.get(item.id)}.${i + 1}`))
  }
  return Object.fromEntries(numbers)
}

/** What makes a stored list not a tree: a repeated id, a parent that is not there, an item above itself. Empty when it is one. */
export function treeProblems(items: readonly TreeItem[]): TreeProblem[] {
  const out: TreeProblem[] = []
  const byId = new Map<string, TreeItem>()
  for (const item of items) {
    if (byId.has(item.id)) out.push({ id: item.id, problem: 'duplicate_id' })
    else byId.set(item.id, item)
  }
  for (const item of byId.values()) {
    if (item.parentId !== undefined && !byId.has(item.parentId)) out.push({ id: item.id, problem: 'missing_parent' })
    const seen = new Set<string>()
    let parent = item.parentId
    while (parent !== undefined && !seen.has(parent)) {
      if (parent === item.id) {
        out.push({ id: item.id, problem: 'circle' })
        break
      }
      seen.add(parent)
      parent = byId.get(parent)?.parentId
    }
  }
  return out
}

/** The item with a new parent and order, or the item itself when neither changes. A top-level item carries no `parentId` key. */
function placed<T extends TreeItem>(item: T, parentId: string | undefined, order: number): T {
  if (item.parentId === parentId && item.order === order) return item
  const next: T = { ...item, order }
  if (parentId === undefined) delete next.parentId
  else next.parentId = parentId
  return next
}

/** The list with `item` put at `place`, and the siblings it joins and leaves numbered again. */
function settle<T extends TreeItem>(items: readonly T[], item: T, place: TreePlace): T[] {
  const others = items.filter((i) => i.id !== item.id)
  const map = childMap(others)
  const siblings = [...(map.get(place.parentId) ?? [])]
  const wanted = place.index === undefined || Number.isNaN(place.index) ? siblings.length : Math.trunc(place.index)
  siblings.splice(Math.min(Math.max(wanted, 0), siblings.length), 0, item)

  const changed = new Map<string, T>()
  siblings.forEach((sibling, order) => changed.set(sibling.id, placed(sibling, place.parentId, order)))
  const old = items.find((i) => i.id === item.id)
  if (old && old.parentId !== place.parentId) (map.get(old.parentId) ?? []).forEach((s, order) => changed.set(s.id, placed(s, s.parentId, order)))

  const result = items.map((i) => changed.get(i.id) ?? i)
  return old ? result : [...result, changed.get(item.id)!]
}

/** Add a new item at a place; its own `parentId` and `order` are replaced by the place. */
export function addTreeItem<T extends TreeItem>(items: readonly T[], item: T, place: TreePlace = {}): TreeResult<T> {
  if (items.some((i) => i.id === item.id)) return { ok: false, reason: 'duplicate_id' }
  if (place.parentId !== undefined && !items.some((i) => i.id === place.parentId)) return { ok: false, reason: 'no_such_parent' }
  return { ok: true, items: settle(items, item, place) }
}

/** Move an item, with everything below it, to a place. `index` counts the new siblings without the moved item. */
export function moveTreeItem<T extends TreeItem>(items: readonly T[], id: string, place: TreePlace): TreeResult<T> {
  const item = items.find((i) => i.id === id)
  if (!item) return { ok: false, reason: 'no_such_item' }
  const { parentId } = place
  if (parentId !== undefined) {
    if (!items.some((i) => i.id === parentId)) return { ok: false, reason: 'no_such_parent' }
    if (parentId === id || treeAncestors(items, parentId).includes(id)) return { ok: false, reason: 'under_itself' }
  }
  return { ok: true, items: settle(items, item, place) }
}

/** Make an item the last child of the sibling before it. */
export function indentTreeItem<T extends TreeItem>(items: readonly T[], id: string): TreeResult<T> {
  const item = items.find((i) => i.id === id)
  if (!item) return { ok: false, reason: 'no_such_item' }
  const siblings = treeChildren(items, item.parentId)
  const previous = siblings[siblings.findIndex((s) => s.id === id) - 1]
  return previous ? moveTreeItem(items, id, { parentId: previous.id }) : { ok: false, reason: 'no_previous_sibling' }
}

/** Make an item the next sibling of its parent. The siblings after it stay where they are. */
export function outdentTreeItem<T extends TreeItem>(items: readonly T[], id: string): TreeResult<T> {
  const item = items.find((i) => i.id === id)
  if (!item) return { ok: false, reason: 'no_such_item' }
  const parent = items.find((i) => i.id === item.parentId)
  if (!parent) return { ok: false, reason: 'at_top_level' }
  const index = treeChildren(items, parent.parentId).findIndex((s) => s.id === parent.id) + 1
  return moveTreeItem(items, id, { parentId: parent.parentId, index })
}

/** Remove an item and everything below it; `removed` is their ids in reading order. */
export function removeTreeItem<T extends TreeItem>(items: readonly T[], id: string): { ok: true; items: T[]; removed: string[] } | { ok: false; reason: TreeRefusal } {
  const item = items.find((i) => i.id === id)
  if (!item) return { ok: false, reason: 'no_such_item' }
  const removed = treeSubtree(items, id).map((i) => i.id)
  const gone = new Set(removed)
  const kept = items.filter((i) => !gone.has(i.id))
  const changed = new Map(treeChildren(kept, item.parentId).map((s, order) => [s.id, placed(s, s.parentId, order)]))
  return { ok: true, items: kept.map((i) => changed.get(i.id) ?? i), removed }
}

/**
 * A value for every item, worked out from the bottom up: a leaf's value is its own, a parent's is what `combine` makes of its children's
 * values (in order). `leaf` is not asked about a parent.
 */
export function rollUpTree<T extends TreeItem, V>(items: readonly T[], leaf: (item: T) => V, combine: (values: V[], item: T) => V): Record<string, V> {
  const map = childMap(items)
  const values = new Map<string, V>()
  for (const { item } of walk(map, map.get(undefined) ?? []).reverse()) {
    const children = map.get(item.id)
    values.set(item.id, children ? combine(children.map((c) => values.get(c.id)!), item) : leaf(item))
  }
  return Object.fromEntries(values)
}

/** The ids of the items that match and of everything above them, so a filtered tree keeps each match in its place. */
export function keepWithAncestors<T extends TreeItem>(items: readonly T[], match: (item: T) => boolean): Set<string> {
  const parentOf = new Map(items.map((i) => [i.id, i.parentId]))
  const kept = new Set<string>()
  for (const item of items) {
    if (!match(item)) continue
    for (let at: string | undefined = item.id; at !== undefined && !kept.has(at); at = parentOf.get(at)) kept.add(at)
  }
  return kept
}
