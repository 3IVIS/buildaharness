/**
 * Part: a schedule worked out from a tree of tasks, their dependencies and a working calendar: earliest and latest dates, slack, the
 * critical path, late flags and what can be started today. Computed, never stored. Dates are calendar-day strings ("2027-03-01") with no
 * time zone; today is a parameter. The words for a refusal or a flag are the app's. Pure: nothing given is changed.
 */
import { dependencyProblem, leafDependencies, readyItems } from './link-graph'
import type { DependencyScope, GraphLink, LeafDependency } from './link-graph'
import { flattenTree, rollUpTree, treeProblems } from './work-tree'
import type { TreeItem } from './work-tree'

/** Which days are worked: days of the week (0 is Sunday) and single days off. */
export interface WorkingCalendar {
  workingDays: readonly number[]
  holidays?: readonly string[]
}

export const DEFAULT_CALENDAR: WorkingCalendar = { workingDays: [1, 2, 3, 4, 5] }

/** What the schedule needs to know of a task; all optional. A parent's duration and actual dates are not read. */
export interface ScheduleTask {
  /** Working days; 0 is a milestone. A leaf without one counts as 1 and is flagged. */
  duration?: number
  /** Not started before this day; on a parent, this holds for everything below. */
  notBefore?: string
  /** Only raises a flag; never moves a task. */
  due?: string
  actualStart?: string
  actualFinish?: string
  finished?: boolean
  /** Left out: takes no time and has no dates, but what came before it still comes before what came after. */
  dropped?: boolean
}

export interface ScheduleOptions<T extends TreeItem> {
  task: (item: T) => ScheduleTask
  today: string
  /** Without one only day numbers are given, and the deadline and the tasks' dates are not applied (today's `notBefore` check still is). */
  projectStart?: string
  deadline?: string
  calendar?: WorkingCalendar
  /** Working days a dependency waits after the earlier task; negative overlaps. */
  lag?: (link: GraphLink) => number
}

export interface ScheduledTask {
  /** Working day numbers, the project's first working day being 1. */
  startDay: number
  finishDay: number
  latestStartDay: number
  latestFinishDay: number
  /** The calendar days of the four above, when the project has a start. */
  start?: string
  finish?: string
  latestStart?: string
  latestFinish?: string
  /** Working days; for a parent, from its first start to its last finish. */
  duration: number
  /** Working days it can slip without passing the deadline (or the computed end); negative when already past it. */
  slack: number
  critical: boolean
  /** A leaf with no duration, or a parent of one. */
  noEstimate: boolean
  finished: boolean
  /** Working days past its own due date. */
  lateBy?: number
  /** Unfinished, and its computed finish is before `today`: working days since then. For a parent, the most of anything below it. */
  overdueBy?: number
}

export type ScheduleRefusal = 'bad_date' | 'bad_duration' | 'bad_lag' | 'no_working_days' | 'not_a_tree' | 'ancestor' | 'circle'

export type ScheduleResult =
  | {
      ok: true
      /** By id. A dropped task, and a parent of only dropped tasks, is not in it. */
      tasks: Record<string, ScheduledTask>
      /** The leaves that can be started today, in reading order. */
      ready: string[]
      /** The unfinished leaves with no slack, in reading order. */
      critical: string[]
      /**
       * The chain that sets the computed end, in reading order: the leaves that finish last and, behind each, whatever holds its start.
       * There even when a later deadline leaves everything with slack.
       */
      driving: string[]
      /** Working days between the computed end and a deadline it does not pass; 0 when it ends on it. */
      spare?: number
      finishDay: number
      finish?: string
      /** Working days the computed end is past the deadline. */
      lateBy?: number
      /** True when there is no project start and some date was therefore not applied. */
      datesIgnored: boolean
    }
  | { ok: false; reason: ScheduleRefusal; id?: string }

const DAY = 86_400_000
/** How far from the start a date may be, so a mistyped year cannot make the calendar walk for ever. */
const MAX_SPAN_DAYS = 36_600

/** The day as a count of days since 1970, or nothing when the string is not a real calendar day. */
function dayNumber(text: string): number | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text)
  if (!m) return undefined
  const n = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / DAY
  return dayText(n) === text ? n : undefined
}

function dayText(n: number): string {
  return new Date(n * DAY).toISOString().slice(0, 10)
}

/** Working days numbered from the first one on or after `origin`, which is 0; earlier ones are negative. */
function workingDays(calendar: WorkingCalendar, origin: number) {
  const week = new Set(calendar.workingDays)
  const off = new Set(calendar.holidays ?? [])
  const works = (n: number) => week.has((((n + 4) % 7) + 7) % 7) && !off.has(dayText(n))
  const ahead: number[] = []
  const behind: number[] = []
  let next = origin
  let previous = origin - 1
  const fillAhead = (done: () => boolean) => {
    for (; !done(); next++) if (works(next)) ahead.push(next)
  }
  const fillBehind = (done: () => boolean) => {
    for (; !done(); previous--) if (works(previous)) behind.push(previous)
  }
  /** How many of the sorted `days` come before `n` in the sense of `before`. */
  const count = (days: readonly number[], before: (day: number) => boolean) => {
    let low = 0
    let high = days.length
    while (low < high) {
      const mid = (low + high) >> 1
      if (before(days[mid]!)) low = mid + 1
      else high = mid
    }
    return low
  }
  return {
    /** The number of the first working day on or after `n`. */
    indexOf(n: number): number {
      if (n >= origin) {
        fillAhead(() => next >= n)
        return count(ahead, (d) => d < n)
      }
      fillBehind(() => previous < n)
      return -count(behind, (d) => d >= n)
    },
    dayAt(index: number): number {
      if (index >= 0) {
        fillAhead(() => ahead.length > index)
        return ahead[index]!
      }
      fillBehind(() => behind.length >= -index)
      return behind[-index - 1]!
    },
  }
}

/**
 * The project's working days by number, as a schedule counts them: day 1 is the first working day on or after the start, earlier
 * days are 0 and below. Nothing when the start is not a calendar day or no day of the week is worked.
 */
export function projectDays(projectStart: string, calendar: WorkingCalendar = DEFAULT_CALENDAR): { numberOf(date: string): number | undefined; dateOf(day: number): string } | undefined {
  const origin = dayNumber(projectStart)
  if (origin === undefined || !calendar.workingDays.some((d) => d >= 0 && d <= 6 && Number.isInteger(d))) return undefined
  const cal = workingDays(calendar, origin)
  return {
    /** The number of the first working day on or after the date. */
    numberOf(date) {
      const n = dayNumber(date)
      return n === undefined || Math.abs(n - origin) > MAX_SPAN_DAYS ? undefined : cal.indexOf(n) + 1
    },
    dateOf: (day) => dayText(cal.dayAt(day - 1)),
  }
}

interface Node {
  duration: number
  noEstimate: boolean
  dropped: boolean
  finished: boolean
  notBefore?: number
  actualStart?: number
  actualFinish?: number
  /** Working day boundaries: work runs from the start of day `start` to the start of day `end`. */
  start: number
  end: number
  /** A milestone reached at the end of the work before it, so it is shown on the day before the boundary. */
  atEnd: boolean
  latestEnd: number
}

/** Leaves in an order in which every one comes after what it depends on. The dependencies have no circle. */
function inOrder(ids: readonly string[], deps: readonly LeafDependency[]): string[] {
  const waiting = new Map(ids.map((id) => [id, 0]))
  const next = new Map<string, string[]>(ids.map((id) => [id, []]))
  for (const d of deps) {
    waiting.set(d.to, waiting.get(d.to)! + 1)
    next.get(d.from)!.push(d.to)
  }
  const out = ids.filter((id) => waiting.get(id) === 0)
  for (let i = 0; i < out.length; i++) {
    for (const to of next.get(out[i]!)!) {
      waiting.set(to, waiting.get(to)! - 1)
      if (waiting.get(to) === 0) out.push(to)
    }
  }
  return out
}

/** The schedule of a tree of tasks and its dependencies, or why none can be worked out. */
export function scheduleTree<T extends TreeItem>(items: readonly T[], links: readonly GraphLink[], scope: DependencyScope, options: ScheduleOptions<T>): ScheduleResult {
  const calendar = options.calendar ?? DEFAULT_CALENDAR
  if (!calendar.workingDays.some((d) => d >= 0 && d <= 6 && Number.isInteger(d))) return { ok: false, reason: 'no_working_days' }
  const today = dayNumber(options.today)
  const projectStart = options.projectStart === undefined ? undefined : dayNumber(options.projectStart)
  const deadline = options.deadline === undefined ? undefined : dayNumber(options.deadline)
  if (today === undefined || (options.projectStart !== undefined && projectStart === undefined) || (options.deadline !== undefined && deadline === undefined)) return { ok: false, reason: 'bad_date' }

  const broken = treeProblems(items)[0]
  if (broken) return { ok: false, reason: 'not_a_tree', id: broken.id }
  const refused = dependencyProblem(items, links, scope)
  if (refused) return { ok: false, reason: refused.reason as 'ancestor' | 'circle' }

  const dated = projectStart !== undefined
  const origin = projectStart ?? today
  const near = (n: number) => Math.abs(n - origin) <= MAX_SPAN_DAYS
  if (deadline !== undefined && dated && !near(deadline)) return { ok: false, reason: 'bad_date' }
  let datesIgnored = !dated && deadline !== undefined

  const tree = flattenTree(items).map((e) => e.item)
  const parents = new Set(items.map((i) => i.parentId))
  const tasks = new Map(tree.map((i) => [i.id, options.task(i)]))
  const dates = new Map<string, Partial<Record<'notBefore' | 'due' | 'actualStart' | 'actualFinish', number>>>()
  for (const item of tree) {
    const task = tasks.get(item.id)!
    const read: Partial<Record<'notBefore' | 'due' | 'actualStart' | 'actualFinish', number>> = {}
    for (const key of ['notBefore', 'due', 'actualStart', 'actualFinish'] as const) {
      const text = task[key]
      if (text === undefined) continue
      const n = dayNumber(text)
      if (n === undefined || (dated && !near(n))) return { ok: false, reason: 'bad_date', id: item.id }
      read[key] = n
      if (!dated) datesIgnored = true
    }
    dates.set(item.id, read)
    const d = task.duration
    if (d !== undefined && !parents.has(item.id) && !(Number.isInteger(d) && d >= 0 && d <= MAX_SPAN_DAYS)) return { ok: false, reason: 'bad_duration', id: item.id }
  }

  const lagOf = new Map<string, number>()
  for (const link of links) {
    const lag = options.lag?.(link) ?? 0
    if (!Number.isInteger(lag) || Math.abs(lag) > MAX_SPAN_DAYS) return { ok: false, reason: 'bad_lag', id: link.id }
    lagOf.set(link.id, lag)
  }

  /** The latest not-before date of an item and everything above it. */
  const notBefore = new Map<string, number>()
  for (const item of tree) {
    const own = dates.get(item.id)!.notBefore
    const above = item.parentId === undefined ? undefined : notBefore.get(item.parentId)
    const latest = own === undefined ? above : above === undefined ? own : Math.max(own, above)
    if (latest !== undefined) notBefore.set(item.id, latest)
  }

  // Dropping a parent drops everything below it.
  const out = new Set<string>()
  for (const item of tree) if (tasks.get(item.id)!.dropped === true || (item.parentId !== undefined && out.has(item.parentId))) out.add(item.id)

  const leaves = tree.filter((i) => !parents.has(i.id))
  const deps = leafDependencies(items, links, scope)
  const before = new Map<string, LeafDependency[]>(leaves.map((i) => [i.id, []]))
  const after = new Map<string, LeafDependency[]>(leaves.map((i) => [i.id, []]))
  for (const d of deps) {
    before.get(d.to)!.push(d)
    after.get(d.from)!.push(d)
  }
  const order = inOrder(leaves.map((i) => i.id), deps)

  const cal = workingDays(calendar, origin)
  /** The number of the last working day on or before `n`. */
  const lastBy = (n: number) => cal.indexOf(n + 1) - 1

  // Forward: the earliest each leaf can run.
  const nodes = new Map<string, Node>()
  for (const id of order) {
    const task = tasks.get(id)!
    const own = dates.get(id)!
    const dropped = out.has(id)
    const node: Node = {
      duration: dropped ? 0 : (task.duration ?? 1),
      noEstimate: !dropped && task.duration === undefined,
      dropped,
      finished: task.finished === true,
      start: 0,
      end: 0,
      atEnd: false,
      latestEnd: 0,
    }
    if (dated && !dropped) {
      node.notBefore = notBefore.get(id)
      node.actualStart = own.actualStart
      node.actualFinish = own.actualFinish
    }
    // Each candidate is a boundary and whether it follows work; of two on the same boundary the start of a day wins.
    let best = 1
    const offer = (boundary: number, atEnd: boolean) => {
      best = Math.max(best, boundary * 2 + (atEnd ? 0 : 1))
    }
    if (node.notBefore !== undefined) offer(cal.indexOf(node.notBefore), false)
    for (const d of before.get(id)!) {
      const earlier = nodes.get(d.from)!
      offer(earlier.end + lagOf.get(d.linkId)!, earlier.duration > 0 || earlier.atEnd)
    }
    node.start = Math.floor(best / 2)
    node.atEnd = best % 2 === 0
    node.end = node.start + node.duration
    if (node.actualFinish !== undefined) {
      node.end = lastBy(node.actualFinish) + 1
      node.start = node.actualStart === undefined ? node.end - node.duration : Math.min(cal.indexOf(node.actualStart), node.end)
      node.atEnd = true
    } else if (node.actualStart !== undefined) {
      node.start = cal.indexOf(node.actualStart)
      node.end = node.start + node.duration
      node.atEnd = false
    }
    nodes.set(id, node)
  }

  /** The working day a leaf finishes on: for a milestone, the day it is shown on. */
  const lastDay = (n: Node, end: number) => (n.duration > 0 || n.atEnd ? end - 1 : end)
  const firstDay = (n: Node, start: number) => (n.duration === 0 && n.atEnd ? start - 1 : start)
  const real = order.filter((id) => !nodes.get(id)!.dropped)
  const finishIndex = real.reduce((max, id) => Math.max(max, lastDay(nodes.get(id)!, nodes.get(id)!.end)), 0)
  const target = dated && deadline !== undefined ? lastBy(deadline) : finishIndex

  // Backward: the latest each leaf can run without passing the target.
  for (let i = order.length - 1; i >= 0; i--) {
    const id = order[i]!
    const node = nodes.get(id)!
    let latest = node.duration > 0 || node.atEnd ? target + 1 : target
    for (const d of after.get(id)!) {
      const later = nodes.get(d.to)!
      latest = Math.min(latest, later.latestEnd - later.duration - lagOf.get(d.linkId)!)
    }
    node.latestEnd = latest
  }

  const text = (index: number) => dayText(cal.dayAt(index))
  const due = (id: string) => (dated ? dates.get(id)!.due : undefined)
  const late = (finish: number, by: number | undefined) => (by !== undefined && finish > lastBy(by) ? finish - lastBy(by) : undefined)

  /** Finished items whose finish day is only computed, so they cannot be called late. */
  const undated = new Set<string>()

  const leafResult = (id: string): ScheduledTask | undefined => {
    const n = nodes.get(id)!
    if (n.dropped) return undefined
    if (n.finished && n.actualFinish === undefined) undated.add(id)
    const actual = (value: number | undefined, index: number) => (value === undefined ? text(index) : dayText(value))
    const start = firstDay(n, n.start)
    const finish = Math.max(lastDay(n, n.end), start)
    // A task given only actual dates keeps its length; slack is measured between the boundaries.
    const slack = n.latestEnd - n.end
    const latestStart = firstDay(n, n.latestEnd - n.duration)
    const latestFinish = lastDay(n, n.latestEnd)
    const result: ScheduledTask = {
      startDay: start + 1,
      finishDay: finish + 1,
      latestStartDay: latestStart + 1,
      latestFinishDay: latestFinish + 1,
      duration: Math.max(n.end - n.start, 0),
      slack,
      critical: !n.finished && slack <= 0,
      noEstimate: n.noEstimate,
      finished: n.finished,
    }
    if (dated) {
      result.start = actual(n.actualStart ?? (n.duration === 0 ? n.actualFinish : undefined), start)
      result.finish = actual(n.actualFinish ?? (n.duration === 0 ? n.actualStart : undefined), finish)
      result.latestStart = text(latestStart)
      result.latestFinish = text(latestFinish)
    }
    // A finished task with no actual finish has only a computed date, which says nothing about when it was done.
    const lateBy = undated.has(id) ? undefined : late(finish, due(id))
    if (lateBy !== undefined) result.lateBy = lateBy
    // The plan as computed says this is over; nothing says it was done.
    if (dated && !n.finished && n.actualFinish === undefined && near(today)) {
      const overdueBy = cal.indexOf(today) - finish
      if (overdueBy > 0) result.overdueBy = overdueBy
    }
    return result
  }

  const childIds = new Map<string | undefined, string[]>()
  for (const i of items) {
    const list = childIds.get(i.parentId)
    if (list) list.push(i.id)
    else childIds.set(i.parentId, [i.id])
  }

  const combine = (values: (ScheduledTask | undefined)[], item: T): ScheduledTask | undefined => {
    const kids = values.filter((v): v is ScheduledTask => v !== undefined)
    if (!kids.length) return undefined
    if (childIds.get(item.id)?.some((id) => undated.has(id))) undated.add(item.id)
    const first = kids.reduce((a, b) => (b.startDay < a.startDay ? b : a))
    const last = kids.reduce((a, b) => (b.finishDay > a.finishDay ? b : a))
    const lateFirst = kids.reduce((a, b) => (b.latestStartDay < a.latestStartDay ? b : a))
    const lateLast = kids.reduce((a, b) => (b.latestFinishDay > a.latestFinishDay ? b : a))
    const finished = kids.every((k) => k.finished)
    const result: ScheduledTask = {
      startDay: first.startDay,
      finishDay: last.finishDay,
      latestStartDay: lateFirst.latestStartDay,
      latestFinishDay: lateLast.latestFinishDay,
      duration: kids.every((k) => k.duration === 0) && first.startDay === last.finishDay ? 0 : last.finishDay - first.startDay + 1,
      slack: kids.reduce((min, k) => Math.min(min, k.slack), Infinity),
      critical: kids.some((k) => k.critical),
      noEstimate: kids.some((k) => k.noEstimate),
      finished,
    }
    if (dated) {
      result.start = first.start
      result.finish = last.finish
      result.latestStart = lateFirst.latestStart
      result.latestFinish = lateLast.latestFinish
    }
    const lateBy = undated.has(item.id) ? undefined : late(last.finishDay - 1, due(item.id))
    if (lateBy !== undefined) result.lateBy = lateBy
    const overdueBy = kids.reduce((max, k) => Math.max(max, k.overdueBy ?? 0), 0)
    if (overdueBy > 0) result.overdueBy = overdueBy
    return result
  }

  const rolled = rollUpTree<T, ScheduledTask | undefined>(items, (item) => leafResult(item.id), combine)
  const scheduled: Record<string, ScheduledTask> = {}
  for (const item of tree) if (!out.has(item.id) && rolled[item.id]) scheduled[item.id] = rolled[item.id]!

  // What no longer holds anything up: finished, or dropped with everything before it cleared.
  const cleared = new Set<string>()
  for (const id of order) if (nodes.get(id)!.finished || (nodes.get(id)!.dropped && before.get(id)!.every((d) => cleared.has(d.from)))) cleared.add(id)
  const ready = readyItems(items, links, scope, {
    finished: (i) => cleared.has(i.id),
    eligible: (i) => !nodes.get(i.id)!.dropped && (notBefore.get(i.id) ?? today) <= today,
  })

  const driving = new Set<string>()
  const walk = real.filter((id) => lastDay(nodes.get(id)!, nodes.get(id)!.end) === finishIndex)
  while (walk.length) {
    const id = walk.pop()!
    if (driving.has(id)) continue
    driving.add(id)
    const node = nodes.get(id)!
    for (const d of before.get(id)!) if (nodes.get(d.from)!.end + lagOf.get(d.linkId)! === node.start) walk.push(d.from)
  }

  const result: ScheduleResult = {
    ok: true,
    tasks: scheduled,
    ready,
    critical: leaves.map((i) => i.id).filter((id) => scheduled[id]?.critical),
    driving: leaves.map((i) => i.id).filter((id) => driving.has(id) && scheduled[id]),
    finishDay: finishIndex + 1,
    datesIgnored,
  }
  if (dated && real.length) {
    result.finish = text(finishIndex)
    const lateBy = late(finishIndex, deadline)
    if (lateBy !== undefined) result.lateBy = lateBy
    else if (deadline !== undefined) result.spare = lastBy(deadline) - finishIndex
  }
  return result
}

/**
 * What must not start before `today` so that no unfinished work lies in the past. `move` are the leaves to give that date, as few as
 * carry everything else along through the dependencies; `started` are overdue leaves with an actual start, which such a date does not
 * move. Nothing when no schedule can be worked out. Nothing given is changed, and nothing is stored.
 */
export function unfinishedToToday<T extends TreeItem>(items: readonly T[], links: readonly GraphLink[], scope: DependencyScope, options: ScheduleOptions<T>): { move: string[]; started: string[] } | undefined {
  const parents = new Set(items.map((i) => i.parentId))
  const leaves = flattenTree(items).map((e) => e.item).filter((i) => !parents.has(i.id))
  const moved = new Set<string>()
  for (;;) {
    const schedule = scheduleTree(items, links, scope, {
      ...options,
      task: (item) => (moved.has(item.id) ? { ...options.task(item), notBefore: options.today } : options.task(item)),
    })
    if (!schedule.ok) return undefined
    const overdue = leaves.filter((i) => schedule.tasks[i.id]?.overdueBy !== undefined)
    const started = new Set(overdue.filter((i) => options.task(i).actualStart !== undefined).map((i) => i.id))
    const movable = new Set(overdue.filter((i) => !started.has(i.id) && !moved.has(i.id)).map((i) => i.id))
    if (movable.size === 0) return { move: leaves.filter((i) => moved.has(i.id)).map((i) => i.id), started: [...started] }
    // Only the first of each chain: what follows it may be carried along.
    const held = new Set(leafDependencies(items, links, scope).filter((d) => movable.has(d.from)).map((d) => d.to))
    const first = [...movable].filter((id) => !held.has(id))
    for (const id of first.length ? first : movable) moved.add(id)
  }
}
