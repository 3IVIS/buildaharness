/**
 * Part: where the bars, dependency arrows, date marks and reference lines of a timeline go, and what dragging a bar asks for.
 * The x axis counts working days, numbered as a schedule numbers them, so days off take no room. No screen and no words: the
 * app draws what is returned and formats the dates. Pure: nothing given is changed.
 */
import { projectDays } from './schedule'
import type { ScheduledTask, WorkingCalendar } from './schedule'
import type { TreeItem } from './work-tree'

export type TimelineZoom = 'day' | 'week' | 'month'

/** Pixels per working day at each zoom. */
export const TIMELINE_DAY_WIDTH: Record<TimelineZoom, number> = { day: 28, week: 10, month: 3 }

export interface TimelineLink {
  id: string
  from: string
  to: string
}

export interface TimelineInput<L extends TimelineLink = TimelineLink> {
  /** The ids of the rows that show, top to bottom. */
  rows: readonly string[]
  /** The whole tree, so a link into a closed branch is drawn to the row that stands for it. */
  items: readonly TreeItem[]
  /** The schedule's tasks by id; a row without one has no bar. */
  tasks: Readonly<Record<string, ScheduledTask>>
  links: readonly L[]
  zoom: TimelineZoom
  rowHeight: number
  /** Without it there are only day numbers: no dates, no today line and no deadline line. */
  calendar?: { projectStart: string; calendar?: WorkingCalendar }
  today?: string
  deadline?: string
  /** Pixels per working day, instead of the zoom's own (to fit the plan into a width); the zoom still chooses the ticks. */
  dayWidth?: number
  /** Where tasks ran in an earlier version, in this plan's day numbers; each such bar also says where it was. */
  compare?: Readonly<Record<string, { startDay: number; finishDay: number }>>
}

export interface TimelineBar {
  id: string
  row: number
  kind: 'task' | 'summary' | 'milestone'
  x: number
  /** 0 for a milestone, which is a point at `x`. */
  width: number
  /** How far past its end it could run without delaying the end; 0 when there is no room. */
  slackWidth: number
  /** Where the compared version had it. */
  was?: { x: number; width: number }
}

export interface TimelineArrow<L> {
  link: L
  /** The corners of the line, from the earlier bar's end to the later bar's start. */
  points: [number, number][]
}

export interface TimelineTick {
  x: number
  day: number
  date?: string
}

export interface TimelineLayout<L> {
  dayWidth: number
  firstDay: number
  lastDay: number
  width: number
  height: number
  bars: TimelineBar[]
  arrows: TimelineArrow<L>[]
  ticks: TimelineTick[]
  todayX?: number
  deadlineX?: number
}

/** Days kept empty after the last thing drawn. */
const PADDING = 3
/** A today line further than this from the plan would only stretch the axis, so it is left out. */
const TODAY_REACH = 60
const STUB = 5

const nextDate = (date: string): string | undefined => {
  const t = Date.parse(`${date}T00:00:00Z`)
  return Number.isNaN(t) ? undefined : new Date(t + 86_400_000).toISOString().slice(0, 10)
}
const weekOf = (date: string): number => Math.floor((Date.parse(`${date}T00:00:00Z`) / 86_400_000 + 3) / 7)

export function timelineLayout<L extends TimelineLink>(input: TimelineInput<L>): TimelineLayout<L> {
  const { rows, items, tasks, zoom, rowHeight } = input
  const dayWidth = input.dayWidth ?? TIMELINE_DAY_WIDTH[zoom]
  const days = input.calendar && projectDays(input.calendar.projectStart, input.calendar.calendar)
  const scheduled = Object.values(tasks)
  const compared = rows.flatMap((id) => (tasks[id] && input.compare?.[id] ? [input.compare[id]!] : []))
  const planFirst = compared.reduce((n, t) => Math.min(n, t.startDay), scheduled.reduce((n, t) => Math.min(n, t.startDay), 1))
  const planLast = compared.reduce((n, t) => Math.max(n, t.finishDay), scheduled.reduce((n, t) => Math.max(n, t.finishDay, t.latestFinishDay), 1))

  // The deadline line sits after its day; the today line before it.
  const after = input.deadline === undefined ? undefined : nextDate(input.deadline)
  const deadlineDay = after === undefined ? undefined : days?.numberOf(after)
  let todayDay = input.today === undefined ? undefined : days?.numberOf(input.today)
  if (todayDay !== undefined && (todayDay < planFirst - TODAY_REACH || todayDay > planLast + TODAY_REACH)) todayDay = undefined

  const firstDay = Math.min(planFirst, todayDay ?? planFirst, deadlineDay ?? planFirst)
  const lastDay = Math.max(planLast, todayDay ?? planLast, deadlineDay === undefined ? planLast : deadlineDay - 1) + PADDING
  const x = (day: number) => (day - firstDay) * dayWidth

  const parents = new Set(items.map((i) => i.parentId))
  const rowOf = new Map(rows.map((id, row) => [id, row]))
  const bars: TimelineBar[] = []
  rows.forEach((id, row) => {
    const t = tasks[id]
    if (!t) return
    const kind = t.duration === 0 ? 'milestone' : parents.has(id) ? 'summary' : 'task'
    // A milestone is drawn in the middle of the day it is shown on.
    const left = x(t.startDay) + (kind === 'milestone' ? dayWidth / 2 : 0)
    const width = kind === 'milestone' ? 0 : (t.finishDay - t.startDay + 1) * dayWidth
    const slackWidth = t.finished ? 0 : Math.max(x(t.latestFinishDay + 1) - x(t.finishDay + 1), 0)
    const old = input.compare?.[id]
    const was = old && { x: x(old.startDay) + (kind === 'milestone' ? dayWidth / 2 : 0), width: kind === 'milestone' ? 0 : (old.finishDay - old.startDay + 1) * dayWidth }
    bars.push({ id, row, kind, x: left, width, slackWidth, ...(was && { was }) })
  })
  const barOf = new Map(bars.map((b) => [b.id, b]))

  const parentOf = new Map(items.map((i) => [i.id, i.parentId]))
  /** The row that stands for an item: itself, or the nearest one above it that shows. */
  const shown = (id: string): string | undefined => {
    for (let at: string | undefined = id; at !== undefined; at = parentOf.get(at)) if (rowOf.has(at)) return at
    return undefined
  }
  const drawn = new Set<string>()
  const arrows: TimelineArrow<L>[] = []
  for (const link of input.links) {
    // An end with no dates (dropped) gets no arrow.
    if (!tasks[link.from] || !tasks[link.to]) continue
    const a = shown(link.from)
    const b = shown(link.to)
    const from = a === undefined ? undefined : barOf.get(a)
    const to = b === undefined ? undefined : barOf.get(b)
    const key = JSON.stringify([a, b])
    if (!from || !to || from === to || drawn.has(key)) continue
    drawn.add(key)
    const sx = from.x + from.width
    const sy = from.row * rowHeight + rowHeight / 2
    const tx = to.x
    const ty = to.row * rowHeight + rowHeight / 2
    const mid = ty + (to.row > from.row ? -rowHeight / 2 : rowHeight / 2)
    const points: [number, number][] = tx >= sx + 2 * STUB
      ? [[sx, sy], [sx + STUB, sy], [sx + STUB, ty], [tx, ty]]
      : [[sx, sy], [sx + STUB, sy], [sx + STUB, mid], [tx - STUB, mid], [tx - STUB, ty], [tx, ty]]
    arrows.push({ link, points })
  }

  const ticks: TimelineTick[] = []
  for (let day = firstDay; day <= lastDay; day++) {
    const date = days?.dateOf(day)
    let marked: boolean
    if (zoom === 'day') marked = true
    else if (date === undefined) marked = (day - 1) % (zoom === 'week' ? 5 : 20) === 0
    else {
      const before = days!.dateOf(day - 1)
      marked = zoom === 'week' ? weekOf(date) !== weekOf(before) : date.slice(0, 7) !== before.slice(0, 7)
    }
    if (marked) ticks.push({ x: x(day), day, ...(date === undefined ? {} : { date }) })
  }

  return {
    dayWidth,
    firstDay,
    lastDay,
    width: x(lastDay + 1),
    height: rows.length * rowHeight,
    bars,
    arrows,
    ticks,
    ...(todayDay === undefined ? {} : { todayX: x(todayDay) }),
    ...(deadlineDay === undefined ? {} : { deadlineX: x(deadlineDay) }),
  }
}

/**
 * What dragging a bar by `dx` pixels asks for, in whole working days: moving it asks for a new start day, pulling its end asks
 * for a new duration of at least one day. Nothing when it would change nothing.
 */
export function timelineDrag(task: { startDay: number; duration: number }, mode: 'move' | 'resize', dx: number, dayWidth: number): { startDay: number } | { duration: number } | undefined {
  const by = Math.round(dx / dayWidth)
  if (!by) return undefined
  if (mode === 'move') return { startDay: task.startDay + by }
  const duration = Math.max(1, task.duration + by)
  return duration === task.duration ? undefined : { duration }
}
