// List view: pure view-model logic for a list a screen draws: group rows under headers, window the rows to draw,
// move the active row with the keyboard, select a range. Generic over the item type (mail rows, search hits, goals).

export type ListRow<T> = { kind: 'header'; key: string; label: string } | { kind: 'item'; key: string; item: T }

/**
 * Rows for `items` in order, with a header row before each new group. `groupOf` names the group of an item and `keyOf`
 * its row key. Header rows are part of the row sequence, so a window counts them.
 */
export function groupListRows<T>(items: readonly T[], groupOf: (item: T) => string, keyOf: (item: T) => string): ListRow<T>[] {
  const rows: ListRow<T>[] = []
  let current: string | undefined
  for (const item of items) {
    const g = groupOf(item)
    if (g !== current) { rows.push({ kind: 'header', key: `h:${g}`, label: g }); current = g }
    rows.push({ kind: 'item', key: keyOf(item), item })
  }
  return rows
}

/** The day of an ISO date, `YYYY-MM-DD`. */
export const dayKey = (iso: string): string => iso.slice(0, 10)

/** "Today" for an item on or after `now`'s day, else "Earlier" (compared as ISO day strings). */
export function todayOrEarlier(iso: string, now: Date): 'Today' | 'Earlier' {
  return dayKey(iso) >= dayKey(now.toISOString()) ? 'Today' : 'Earlier'
}

export interface WindowRange { start: number; end: number }

/** The rows to render for a scroll position: the visible ones plus a little over. Bounded by the viewport, not by the total. */
export function windowRange(scrollTop: number, viewport: number, rowHeight: number, total: number, overscan = 6): WindowRange {
  if (total <= 0 || rowHeight <= 0) return { start: 0, end: 0 }
  const first = Math.floor(Math.max(0, scrollTop) / rowHeight)
  const last = Math.ceil((Math.max(0, scrollTop) + Math.max(0, viewport)) / rowHeight)
  return { start: Math.max(0, first - overscan), end: Math.min(total, last + overscan) }
}

/** Keeps a row in view: the scrollTop that shows row `index` with the least movement. */
export function scrollToRow(scrollTop: number, viewport: number, rowHeight: number, index: number): number {
  const top = index * rowHeight
  if (top < scrollTop) return top
  if (top + rowHeight > scrollTop + viewport) return top + rowHeight - viewport
  return scrollTop
}

/** Index of the item rows within `rows`, in order; keyboard movement skips headers. */
export function itemIndices<T>(rows: readonly ListRow<T>[]): number[] {
  const out: number[] = []
  rows.forEach((r, i) => { if (r.kind === 'item') out.push(i) })
  return out
}

export type NavKey = 'ArrowDown' | 'ArrowUp' | 'Home' | 'End'

/** The next active row index (into `rows`) for a navigation key, skipping header rows. */
export function nextActive<T>(rows: readonly ListRow<T>[], active: number | undefined, key: NavKey): number | undefined {
  const idx = itemIndices(rows)
  if (idx.length === 0) return undefined
  if (key === 'Home') return idx[0]
  if (key === 'End') return idx[idx.length - 1]
  const pos = active === undefined ? -1 : idx.indexOf(active)
  if (key === 'ArrowDown') return idx[Math.min(idx.length - 1, pos + 1)]
  return idx[Math.max(0, pos < 0 ? 0 : pos - 1)]
}

/** The keys of the item rows between two row indexes, inclusive (a shift-extended selection); `keyOf` defaults to the row key. */
export function rangeKeys<T>(rows: readonly ListRow<T>[], a: number, b: number, keyOf: (item: T, row: ListRow<T>) => string = (_i, r) => r.key): string[] {
  const [lo, hi] = a <= b ? [a, b] : [b, a]
  const out: string[] = []
  for (let i = lo; i <= hi; i++) { const r = rows[i]; if (r?.kind === 'item') out.push(keyOf(r.item, r)) }
  return out
}
