/**
 * Part: editing an outline (an ordered tree of items, see work-tree) with the keyboard and by dragging, with no screen: the rows that show
 * with some branches closed, what a key press asks for, and where a move up, a move down, a new item or a drop puts an item. The places are
 * `TreePlace`s for moveTreeItem and addTreeItem. Pure: nothing is changed.
 */
import { flattenTree, treeAncestors, treeChildren } from './work-tree'
import type { TreeItem, TreePlace } from './work-tree'

export interface OutlineRow<T extends TreeItem> {
  item: T
  depth: number
  hasChildren: boolean
  /** It has children and they are not shown. */
  closed: boolean
}

/** The rows to show, in reading order; everything below a closed item is left out. */
export function outlineRows<T extends TreeItem>(items: readonly T[], closed: ReadonlySet<string> = new Set()): OutlineRow<T>[] {
  const parents = new Set(items.map((i) => i.parentId))
  const out: OutlineRow<T>[] = []
  let hiddenBelow: number | undefined
  for (const { item, depth } of flattenTree(items)) {
    if (hiddenBelow !== undefined && depth > hiddenBelow) continue
    const hasChildren = parents.has(item.id)
    const shut = hasChildren && closed.has(item.id)
    hiddenBelow = shut ? depth : undefined
    out.push({ item, depth, hasChildren, closed: shut })
  }
  return out
}

export interface OutlineKey {
  key: string
  shiftKey?: boolean
  altKey?: boolean
  ctrlKey?: boolean
  metaKey?: boolean
}

export type OutlineCommand = 'add' | 'indent' | 'outdent' | 'move_up' | 'move_down' | 'previous' | 'next' | 'toggle' | 'remove' | 'undo' | 'redo'

/**
 * What a key pressed in a row's title asks for, or nothing (the key is then the text field's own). `text` is the title as typed: only an
 * empty one is removed by Backspace. `edited` says the field holds changes not yet saved, so undo and redo stay the field's own.
 */
export function outlineCommand(press: OutlineKey, field: { text: string; edited?: boolean } = { text: '' }): OutlineCommand | undefined {
  const { key, shiftKey, altKey } = press
  const command = press.ctrlKey || press.metaKey
  if (command) {
    if (altKey) return undefined
    const letter = key.toLowerCase()
    if (letter === 'z') return field.edited ? undefined : shiftKey ? 'redo' : 'undo'
    if (letter === 'y') return field.edited ? undefined : 'redo'
    return key === '.' ? 'toggle' : undefined
  }
  if (altKey) return key === 'ArrowUp' ? 'move_up' : key === 'ArrowDown' ? 'move_down' : undefined
  if (key === 'Tab') return shiftKey ? 'outdent' : 'indent'
  if (shiftKey) return undefined
  if (key === 'Enter') return 'add'
  if (key === 'ArrowUp') return 'previous'
  if (key === 'ArrowDown') return 'next'
  return key === 'Backspace' && field.text === '' ? 'remove' : undefined
}

/** One place up or down among the same parent's children; nothing when already first or last. */
export function outlineStep(items: readonly TreeItem[], id: string, by: -1 | 1): TreePlace | undefined {
  const item = items.find((i) => i.id === id)
  if (!item) return undefined
  const siblings = treeChildren(items, item.parentId)
  const to = siblings.findIndex((s) => s.id === id) + by
  return to < 0 || to >= siblings.length ? undefined : { parentId: item.parentId, index: to }
}

/** Where a new item goes when one is asked for at a row: first inside an open parent, otherwise right after the row. */
export function outlineAfter(items: readonly TreeItem[], id: string, closed: ReadonlySet<string> = new Set()): TreePlace {
  const item = items.find((i) => i.id === id)
  if (!item) return {}
  if (!closed.has(id) && items.some((i) => i.parentId === id)) return { parentId: id, index: 0 }
  return { parentId: item.parentId, index: treeChildren(items, item.parentId).findIndex((s) => s.id === id) + 1 }
}

export type DropZone = 'before' | 'inside' | 'after'

/** Which part of a row the pointer is on: the top and bottom quarters are before and after it, the rest is inside it. */
export function dropZone(offset: number, height: number): DropZone {
  if (height <= 0) return 'inside'
  return offset < height / 4 ? 'before' : offset > (height * 3) / 4 ? 'after' : 'inside'
}

/**
 * Where a dragged item goes when dropped on a row, or nothing when the drop is not possible (on itself or below itself) or changes nothing.
 * "After" an open parent means its first child, which is what the screen shows at that spot.
 */
export function dropPlace(items: readonly TreeItem[], dragged: string, target: string, zone: DropZone, closed: ReadonlySet<string> = new Set()): TreePlace | undefined {
  const moved = items.find((i) => i.id === dragged)
  const on = items.find((i) => i.id === target)
  if (!moved || !on || dragged === target || treeAncestors(items, target).includes(dragged)) return undefined
  // The places count the siblings without the dragged item, as moveTreeItem does.
  const others = items.filter((i) => i.id !== dragged)
  const place: TreePlace =
    zone === 'inside' ? { parentId: target, index: treeChildren(others, target).length }
    : zone === 'after' && !closed.has(target) && others.some((i) => i.parentId === target) ? { parentId: target, index: 0 }
    : { parentId: on.parentId, index: treeChildren(others, on.parentId).findIndex((s) => s.id === target) + (zone === 'after' ? 1 : 0) }
  const same = place.parentId === moved.parentId && place.index === treeChildren(items, moved.parentId).findIndex((s) => s.id === dragged)
  return same ? undefined : place
}
