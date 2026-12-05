import type { FilingRow, FilingView } from './mail-filing-suggestions'

/**
 * What the owner does with the filing suggestions before anything moves: tick or untick threads and change where a thread goes. Pure state over a
 * `FilingView` (no DOM, no mail access); a screen draws it and, when moving is switched on, hands `movePlan` to the code that moves. A destination is
 * `f:<folder id>` (an existing folder), `n:<name>` (a folder Aielia suggested that does not exist yet) or `''` (stays in the inbox). A thread with no
 * destination, or whose destination does not exist yet, is never part of a move plan: it can be ticked, but there is nowhere to put it.
 */
export type Destination = string
export interface Choice { on: boolean; dest: Destination }
export type Choices = Record<string, Choice>

export const existingDest = (folderId: string): Destination => `f:${folderId}`
export const newDest = (name: string): Destination => `n:${name}`
export const isExisting = (d: Destination): boolean => d.startsWith('f:')
export const isNew = (d: Destination): boolean => d.startsWith('n:')

/** The suggestions as they start: every thread with an existing suggested folder ticked, the rest (a new folder, or no suggestion) not. */
export function initialChoices(view: FilingView): Choices {
  const out: Choices = {}
  for (const g of view.groups) {
    const dest = g.isNew ? newDest(g.folder) : existingDest(g.folderId ?? '')
    for (const r of g.rows) out[r.threadId] = { on: !g.isNew, dest }
  }
  for (const r of view.undecidedRows) out[r.threadId] = { on: false, dest: '' }
  return out
}

export function rowsOf(view: FilingView): FilingRow[] {
  return [...view.groups.flatMap((g) => g.rows), ...view.undecidedRows]
}

export function destName(view: FilingView, d: Destination): string {
  if (isNew(d)) return d.slice(2)
  if (isExisting(d)) return view.destinations.find((f) => `f:${f.id}` === d)?.name ?? 'a folder that is gone'
  return 'the inbox'
}

export interface ReviewGroup { dest: Destination; label: string; rows: FilingRow[]; ticked: number }

/** The rows grouped by where they CURRENTLY go (so changing a thread's folder moves it to that group), existing folders first, then new, then no folder. */
export function reviewGroups(view: FilingView, choices: Choices): ReviewGroup[] {
  const by = new Map<Destination, FilingRow[]>()
  for (const r of rowsOf(view)) { const d = choices[r.threadId]?.dest ?? ''; by.set(d, [...(by.get(d) ?? []), r]) }
  const rank = (d: Destination): number => (isExisting(d) ? 0 : isNew(d) ? 1 : 2)
  return [...by].map(([dest, rows]) => ({ dest, label: destName(view, dest), rows, ticked: rows.filter((r) => choices[r.threadId]?.on).length }))
    .sort((a, b) => rank(a.dest) - rank(b.dest) || b.rows.length - a.rows.length || a.label.localeCompare(b.label))
}

export function setThread(c: Choices, threadId: string, patch: Partial<Choice>): Choices {
  const cur = c[threadId]
  if (!cur) return c
  const next = { ...cur, ...patch }
  // Choosing a folder for a thread that had none ticks it (the owner just decided); choosing "inbox" unticks it.
  if (patch.dest !== undefined && patch.on === undefined) next.on = patch.dest !== '' && isExisting(patch.dest) ? (cur.dest === '' || isNew(cur.dest) ? true : cur.on) : false
  return { ...c, [threadId]: next }
}

export function setMany(c: Choices, threadIds: readonly string[], on: boolean): Choices {
  const out = { ...c }
  for (const id of threadIds) if (out[id]) out[id] = { ...out[id]!, on }
  return out
}

export interface MovePlan {
  /** Per existing folder: the threads that would move there. */
  moves: Array<{ folderId: string; folder: string; threadIds: string[] }>
  /** Ticked threads that cannot move yet because their folder does not exist (suggested new folders). */
  needsFolder: Array<{ name: string; threadIds: string[] }>
  /** Threads left where they are: unticked, or no folder. */
  staying: number
  total: number
}

export function movePlan(view: FilingView, choices: Choices): MovePlan {
  const moves = new Map<string, string[]>()
  const needs = new Map<string, string[]>()
  let staying = 0
  const rows = rowsOf(view)
  for (const r of rows) {
    const c = choices[r.threadId]
    if (!c || !c.on || c.dest === '') { staying++; continue }
    if (isExisting(c.dest)) moves.set(c.dest.slice(2), [...(moves.get(c.dest.slice(2)) ?? []), r.threadId])
    else needs.set(c.dest.slice(2), [...(needs.get(c.dest.slice(2)) ?? []), r.threadId])
  }
  return {
    moves: [...moves].map(([folderId, threadIds]) => ({ folderId, folder: destName(view, existingDest(folderId)), threadIds })).sort((a, b) => b.threadIds.length - a.threadIds.length),
    needsFolder: [...needs].map(([name, threadIds]) => ({ name, threadIds })),
    staying, total: rows.length,
  }
}

export const plannedCount = (p: MovePlan): number => p.moves.reduce((n, m) => n + m.threadIds.length, 0)
