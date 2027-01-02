// What the Plan screen shows that is worked out from the plan and the day (plans/aielia_planner_plan.html): the Today list, the filter,
// the calendar dates to export and the comparison with a saved version. No model is asked. Pure: no node:* and no DOM imports.
import { messages } from '@buildaharness/runtime/i18n'
import { keepWithAncestors, projectDays } from '@buildaharness/runtime'
import type { CalendarDate } from '@buildaharness/runtime'
import type { Workplan } from './model.js'
import { workplanView } from './operations.js'
import type { WorkplanView } from './operations.js'

const english = {
  untitledTask: 'Untitled task',
  untitledPlan: 'Untitled plan',
  due: 'Due: {name}',
  deadline: 'Deadline: {name}',
}
const t = messages('aielia.plan-calendar', english)

export interface PlanFilter {
  /** Matched against a task's number, title and owner. */
  text: string
  /** Only the chain that sets the end date, and anything with no slack. */
  chain: boolean
  overdue: boolean
  hideDone: boolean
  owner: string
}

export const NO_PLAN_FILTER: PlanFilter = { text: '', chain: false, overdue: false, hideDone: false, owner: '' }

export const planOwners = (plan: Workplan): string[] => [...new Set(plan.tasks.flatMap((t) => (t.owner ? [t.owner] : [])))].sort((a, b) => a.localeCompare(b))

/** The tasks that set the computed end date, with anything that has no slack. */
export function planChain(view: WorkplanView): Set<string> {
  return view.schedule.ok ? new Set([...view.schedule.driving, ...view.schedule.critical]) : new Set()
}

/** The tasks that pass the filter and the tasks above them, so a match keeps its place; `undefined` when nothing is filtered. */
export function filterPlanTasks(plan: Workplan, view: WorkplanView, filter: PlanFilter): Set<string> | undefined {
  const text = filter.text.trim().toLowerCase()
  if (!text && !filter.chain && !filter.overdue && !filter.hideDone && !filter.owner) return undefined
  const chain = planChain(view)
  const parents = new Set(plan.tasks.map((t) => t.parentId))
  return keepWithAncestors(plan.tasks, (t) => {
    // Everything but the words is asked of the tasks that hold the work.
    if (parents.has(t.id) && (filter.chain || filter.overdue || filter.hideDone)) return false
    const s = view.schedule.ok ? view.schedule.tasks[t.id] : undefined
    if (filter.chain && !chain.has(t.id)) return false
    if (filter.overdue && s?.overdueBy === undefined) return false
    if (filter.hideDone && (view.status[t.id] === 'done' || view.status[t.id] === 'dropped')) return false
    if (filter.owner && t.owner !== filter.owner) return false
    return !text || `${view.numbers[t.id]} ${t.title} ${t.owner ?? ''}`.toLowerCase().includes(text)
  })
}

export interface PlanToday {
  /** Should have finished by today. */
  overdue: string[]
  inProgress: string[]
  /** Can be started now. */
  canStart: string[]
  /** Not yet startable, planned to start within the next five working days. */
  thisWeek: string[]
}

/** The leaves that matter today, each in one group only, in reading order. */
export function planToday(plan: Workplan, view: WorkplanView, today: string): PlanToday {
  const parents = new Set(plan.tasks.map((t) => t.parentId))
  const ready = new Set(view.ready)
  const now = plan.projectStart === undefined ? undefined : projectDays(plan.projectStart, plan.calendar)?.numberOf(today)
  const out: PlanToday = { overdue: [], inProgress: [], canStart: [], thisWeek: [] }
  const order = Object.keys(view.numbers).sort((a, b) => view.numbers[a]!.localeCompare(view.numbers[b]!, 'en', { numeric: true }))
  const byId = new Map(plan.tasks.map((t) => [t.id, t]))
  for (const id of order) {
    const t = byId.get(id)!
    if (parents.has(id) || t.status === 'done' || t.status === 'dropped') continue
    const s = view.schedule.ok ? view.schedule.tasks[id] : undefined
    if (s?.overdueBy !== undefined) out.overdue.push(id)
    else if (t.status === 'doing') out.inProgress.push(id)
    else if (ready.has(id) && !(now !== undefined && s && s.startDay > now)) out.canStart.push(id)
    else if (now !== undefined && s && s.startDay >= now && s.startDay < now + 5) out.thisWeek.push(id)
  }
  return out
}

/** The dates worth a calendar: milestones on the day they are reached, and due dates. */
export function planCalendarDates(plan: Workplan, today: string): CalendarDate[] {
  const view = workplanView(plan, today)
  const parents = new Set(plan.tasks.map((t) => t.parentId))
  const out: CalendarDate[] = []
  for (const task of plan.tasks) {
    if (view.status[task.id] === 'dropped') continue
    const name = `${task.title.trim() || t('untitledTask')} (${plan.title.trim() || t('untitledPlan')})`
    const s = view.schedule.ok ? view.schedule.tasks[task.id] : undefined
    if (!parents.has(task.id) && s?.duration === 0 && s.finish) out.push({ id: `${plan.id}-${task.id}-milestone`, date: s.finish, title: name })
    if (task.due) out.push({ id: `${plan.id}-${task.id}-due`, date: task.due, title: t('due', { name }) })
  }
  if (plan.deadline) out.push({ id: `${plan.id}-deadline`, date: plan.deadline, title: t('deadline', { name: plan.title.trim() || t('untitledPlan') }) })
  return out
}

export interface PlanComparison {
  /** Where the version had each task that is in both, in the present plan's working day numbers, and how many days later it now ends. */
  tasks: Record<string, { startDay: number; finishDay: number; slipped: number }>
  /** Working days the plan now ends after where the version had it; negative is earlier. */
  endSlip: number
  added: number
  removed: number
}

/** The present plan against a saved version; nothing when either has no schedule. */
export function comparePlans(plan: Workplan, version: Workplan, today: string): PlanComparison | undefined {
  const now = workplanView(plan, today).schedule
  const then = workplanView(version, today).schedule
  if (!now.ok || !then.ok) return undefined
  // The version's working day 1 in the present plan's numbering. Its dates are not read back: a date on a day off would move by one.
  const days = plan.projectStart === undefined || version.projectStart === undefined ? undefined : projectDays(plan.projectStart, plan.calendar)
  const shift = days ? (days.numberOf(version.projectStart!) ?? 1) - 1 : 0
  const tasks: PlanComparison['tasks'] = {}
  for (const [id, was] of Object.entries(then.tasks)) {
    const is = now.tasks[id]
    if (!is) continue
    const finishDay = was.finishDay + shift
    tasks[id] = { startDay: was.startDay + shift, finishDay, slipped: is.finishDay - finishDay }
  }
  const ids = new Set(plan.tasks.map((t) => t.id))
  const before = new Set(version.tasks.map((t) => t.id))
  return {
    tasks,
    endSlip: now.finishDay - (then.finishDay + shift),
    added: plan.tasks.filter((t) => !before.has(t.id)).length,
    removed: version.tasks.filter((t) => !ids.has(t.id)).length,
  }
}
