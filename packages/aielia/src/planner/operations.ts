// The only way a plan's tasks, dependencies and calendar change (plans/aielia_planner_plan.html, 6.2), by hand or by a model: typed
// operations, checked, applied all or none; when a batch must be previewed first; and the computed view (schedule plus the code checks of
// 6.4). The rules plug into the shared operation_batch part, and applyWorkplanOperations runs the same rules in memory.
// Reasons are sent back to a model on its one retry, so they are plain English sentences. Pure: no node:* and no DOM imports.
import { messages } from '@buildaharness/runtime/i18n'
import { z } from 'zod'
import { addTreeItem, AppRefSchema, applyOperations, checkDependency, dependencyProblem, leafDependencies, moveTreeItem, nextLinkId, numberTree, removeTreeItem, rollUpTree, scheduleTree, treeProblems, unfinishedToToday } from '@buildaharness/runtime'
import type { BatchDraft, OperationRules, ScheduleOptions, ScheduleResult } from '@buildaharness/runtime'
import { DaySchema, DurationSchema, LagSchema, WORKPLAN_DEPENDENCY, WorkplanStatusSchema } from './model.js'
import type { Workplan, WorkplanLink, WorkplanStatus, WorkplanTask } from './model.js'

const id = z.string().min(1)
const clearable = <T extends z.ZodType>(schema: T) => schema.nullable().optional()

const taskFields = {
  title: z.string().optional(),
  notes: z.string().optional(),
  doneWhen: z.string().optional(),
  status: WorkplanStatusSchema.optional(),
  blockedReason: clearable(z.string()),
  duration: clearable(DurationSchema),
  notBefore: clearable(DaySchema),
  due: clearable(DaySchema),
  actualStart: clearable(DaySchema),
  actualFinish: clearable(DaySchema),
  owner: clearable(z.string()),
  refs: clearable(z.array(AppRefSchema)),
}

/** `null` clears a field. `set_calendar` also holds the project start and deadline. */
export const WorkplanOperationSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('add_task'), id, parentId: id.optional(), index: z.number().int().optional(), ...taskFields, title: z.string() }).strict(),
  z.object({ op: z.literal('update_task'), id, ...taskFields }).strict(),
  z.object({ op: z.literal('move_task'), id, parentId: id.optional(), index: z.number().int().optional() }).strict(),
  z.object({ op: z.literal('remove_task'), id }).strict(),
  z.object({ op: z.literal('add_link'), from: id, to: id, lag: LagSchema.optional(), reason: z.string().optional() }).strict(),
  z.object({ op: z.literal('update_link'), id, lag: LagSchema.optional(), reason: clearable(z.string()) }).strict(),
  z.object({ op: z.literal('remove_link'), id }).strict(),
  z.object({ op: z.literal('set_calendar'), workingDays: z.array(z.number().int().min(0).max(6)).min(1).optional(), holidays: z.array(DaySchema).optional(), projectStart: clearable(DaySchema), deadline: clearable(DaySchema) }).strict(),
  // Never asked of a model: added to a review's fix, so that the change and closing its issue are one undo step.
  z.object({ op: z.literal('close_issue'), id }).strict(),
  z.object({ op: z.literal('update_plan'), title: z.string().optional(), goal: z.string().optional(), doneMeans: z.string().optional() }).strict(),
])
export type WorkplanOperation = z.infer<typeof WorkplanOperationSchema>

/** Who the operations come from: it decides the origin of what they add, and whether a duration is a guess. */
export type WorkplanAuthor = 'person' | 'model'

/** The plan as the items operation_batch and the change log work on: `plan`, `task:<id>` and `link:<id>`. */
export type WorkplanHeader = Omit<Workplan, 'tasks' | 'links' | 'revision'>
export type WorkplanItem = WorkplanHeader | WorkplanTask | WorkplanLink

export function workplanItems(plan: Workplan): { id: string; state: WorkplanItem }[] {
  const { tasks, links, revision: _revision, ...header } = plan
  return [
    { id: 'plan', state: header },
    ...tasks.map((t) => ({ id: `task:${t.id}`, state: t })),
    ...links.map((l) => ({ id: `link:${l.id}`, state: l })),
  ]
}

export function workplanFromItems(items: readonly { id: string; state: WorkplanItem }[], revision: number): Workplan {
  const header = items.find((i) => i.id === 'plan')?.state as WorkplanHeader
  const of = <T>(prefix: string) => items.filter((i) => i.id.startsWith(prefix)).map((i) => i.state as T)
  return { ...header, tasks: of<WorkplanTask>('task:'), links: of<WorkplanLink>('link:'), revision }
}

const tasksIn = (draft: BatchDraft<WorkplanItem>): WorkplanTask[] => draft.ids().filter((i) => i.startsWith('task:')).map((i) => draft.get(i) as WorkplanTask)
const linksIn = (draft: BatchDraft<WorkplanItem>): WorkplanLink[] => draft.ids().filter((i) => i.startsWith('link:')).map((i) => draft.get(i) as WorkplanLink)

/** Writes a changed task list to the draft: only the items that differ (the tree part returns an unchanged item as it is). */
function putTasks(draft: BatchDraft<WorkplanItem>, before: readonly WorkplanTask[], after: readonly WorkplanTask[]): void {
  const old = new Map(before.map((t) => [t.id, t]))
  for (const task of after) {
    if (old.get(task.id) !== task) draft.set(`task:${task.id}`, task)
    old.delete(task.id)
  }
  for (const gone of old.keys()) draft.delete(`task:${gone}`)
}

const named = (tasks: readonly WorkplanTask[], taskId: string): string => `${taskId} "${tasks.find((t) => t.id === taskId)?.title ?? ''}"`
const circleText = (tasks: readonly WorkplanTask[], circle: readonly string[]): string => `it would make a circle: ${circle.map((c) => named(tasks, c)).join(' → ')}`

/** The fields a task with children takes from them, so they cannot be typed. */
const DERIVED = ['status', 'blockedReason', 'duration', 'actualStart', 'actualFinish'] as const

function withFields(task: WorkplanTask, fields: Record<string, unknown>, by: WorkplanAuthor): WorkplanTask {
  const next = { ...task } as Record<string, unknown>
  for (const [key, value] of Object.entries(fields)) {
    if (value === null) delete next[key]
    else if (value !== undefined) next[key] = value
  }
  if (fields.duration !== undefined) {
    if (by === 'model' && fields.duration !== null) next.durationGuess = true
    else delete next.durationGuess
  }
  return next as WorkplanTask
}

/** Starts the reason for an operation of the wrong shape; its rest is the validator's words, for the model's retry only. */
export const SHAPE_REASON = 'not a valid operation at '

const english = {
  durationRange: 'Working days must be a whole number from 0 to 36600.',
  lagRange: 'Lag must be a whole number of working days from -36600 to 36600.',
  untitledTask: 'Untitled task',
  anotherTask: 'another task',
  notAllowed: 'That value is not allowed here.',
  changedMeanwhile: 'The plan changed in the meantime. Try again.',
  dependencyGone: 'That dependency is no longer in the plan.',
  taskGone: 'That task is no longer in the plan.',
  issueGone: 'That issue is no longer in the plan.',
  underItself: '{task} cannot be moved under itself.',
  alreadyDepends: '{task} already depends on {other}.',
  aboveOrBelow: 'A task cannot depend on a task above or below it: {task} and {other}.',
  onItself: '{task} cannot depend on itself.',
}
const t = messages('aielia.plan-refusals', english)

const ranges = (): Record<string, string> => ({
  duration: t('durationRange'),
  lag: t('lagRange'),
})

/** Why a change made by hand was refused, in words for the person: tasks by their names, and no field paths or validator words. */
export function planRefusalText(plan: Workplan, reasons: readonly { reason: string }[]): string {
  const nameOf = (taskId: string): string => {
    const t2 = plan.tasks.find((x) => x.id === taskId)
    return t2 ? `"${t2.title.trim() || t('untitledTask')}"` : t('anotherTask')
  }
  return reasons.map(({ reason }) => {
    if (reason.startsWith(SHAPE_REASON)) return ranges()[reason.slice(SHAPE_REASON.length).split(':')[0]!] ?? t('notAllowed')
    // These name a task or link by its id only, mostly because the plan on screen is behind the stored one.
    if (/^there is already a task /.test(reason)) return t('changedMeanwhile')
    const gone = /^there is no (task|link|issue) /.exec(reason)
    if (gone) return gone[1] === 'link' ? t('dependencyGone') : gone[1] === 'task' ? t('taskGone') : t('issueGone')
    let m = /^task (\S+) cannot be moved under itself$/.exec(reason)
    if (m) return t('underItself', { task: nameOf(m[1]!) })
    m = /^(\S+) already depends on (\S+) \(link \S+\)$/.exec(reason)
    if (m) return t('alreadyDepends', { task: nameOf(m[1]!), other: nameOf(m[2]!) })
    m = /^a task cannot depend on a task above or below it \((\S+), (\S+)\)$/.exec(reason)
    if (m) return t('aboveOrBelow', { task: nameOf(m[1]!), other: nameOf(m[2]!) })
    m = /^task (\S+) cannot depend on itself$/.exec(reason)
    if (m) return t('onItself', { task: nameOf(m[1]!) })
    return plan.tasks.reduce((said, task) => said.split(`${task.id} "${task.title}"`).join(`"${task.title.trim() || t('untitledTask')}"`), reason)
  }).join('; ')
}

export function workplanRules(by: WorkplanAuthor): OperationRules<WorkplanItem, WorkplanOperation> {
  return {
    apply(draft, raw) {
      const parsed = WorkplanOperationSchema.safeParse(raw)
      if (!parsed.success) {
        const issue = parsed.error.issues[0]!
        return `${SHAPE_REASON}${issue.path.join('.') || 'the top level'}: ${issue.message}`
      }
      const op = parsed.data
      const tasks = tasksIn(draft)
      const links = linksIn(draft)
      const task = (taskId: string) => tasks.find((t) => t.id === taskId)
      if (by === 'model' && 'refs' in op) return 'links to other apps are made by the person'

      switch (op.op) {
        case 'add_task': {
          const { op: _op, id: taskId, parentId, index, ...fields } = op
          const blank: WorkplanTask = { id: taskId, order: 0, title: '', notes: '', doneWhen: '', status: 'todo', origin: by }
          const result = addTreeItem(tasks, withFields(blank, fields, by), { parentId, index })
          if (!result.ok) return result.reason === 'duplicate_id' ? `there is already a task ${taskId}` : `there is no task ${parentId}`
          return putTasks(draft, tasks, result.items)
        }
        case 'update_task': {
          const { op: _op, id: taskId, ...fields } = op
          const old = task(taskId)
          if (!old) return `there is no task ${taskId}`
          const typed = DERIVED.filter((key) => fields[key] !== undefined)
          if (typed.length > 0 && tasks.some((t) => t.parentId === taskId)) return `task ${named(tasks, taskId)} has subtasks, so its ${typed.join(', ')} comes from them`
          return draft.set(`task:${taskId}`, withFields(old, fields, by))
        }
        case 'move_task': {
          const result = moveTreeItem(tasks, op.id, { parentId: op.parentId, index: op.index })
          if (!result.ok) return result.reason === 'no_such_item' ? `there is no task ${op.id}` : result.reason === 'no_such_parent' ? `there is no task ${op.parentId}` : `task ${op.id} cannot be moved under itself`
          return putTasks(draft, tasks, result.items)
        }
        case 'remove_task': {
          const result = removeTreeItem(tasks, op.id)
          if (!result.ok) return `there is no task ${op.id}`
          putTasks(draft, tasks, result.items)
          const gone = new Set(result.removed)
          for (const l of links) if (gone.has(l.from.id) || gone.has(l.to.id)) draft.delete(`link:${l.id}`)
          return
        }
        case 'add_link': {
          for (const at of [op.from, op.to]) if (!task(at)) return `there is no task ${at}`
          const extra = { ...(op.lag !== undefined && { lag: op.lag }), ...(op.reason !== undefined && { reason: op.reason }) }
          const there = links.find((l) => l.from.id === op.from && l.to.id === op.to)
          if (there) {
            // The person drawing a proposed link confirms it.
            if (by === 'person' && there.origin === 'proposed') return draft.set(`link:${there.id}`, { ...there, ...extra, origin: 'drawn' })
            return `${op.to} already depends on ${op.from} (link ${there.id})`
          }
          const check = checkDependency(tasks, links, WORKPLAN_DEPENDENCY, op.from, op.to)
          if (!check.ok) {
            if (check.reason === 'circle') return circleText(tasks, check.circle)
            return check.reason === 'ancestor' ? `a task cannot depend on a task above or below it (${op.from}, ${op.to})` : `task ${op.from} cannot depend on itself`
          }
          const link: WorkplanLink = { id: nextLinkId(links), kind: 'depends', from: { type: 'task', id: op.from }, to: { type: 'task', id: op.to }, origin: by === 'person' ? 'drawn' : 'proposed', lag: 0, ...extra }
          return draft.set(`link:${link.id}`, link)
        }
        case 'update_link': {
          const link = links.find((l) => l.id === op.id)
          if (!link) return `there is no link ${op.id}`
          const next: WorkplanLink = { ...link, ...(op.lag !== undefined && { lag: op.lag }), ...(by === 'person' && { origin: 'drawn' as const }) }
          if (op.reason === null) delete next.reason
          else if (op.reason !== undefined) next.reason = op.reason
          return draft.set(`link:${link.id}`, next)
        }
        case 'remove_link':
          if (!links.some((l) => l.id === op.id)) return `there is no link ${op.id}`
          return draft.delete(`link:${op.id}`)
        case 'set_calendar': {
          const header = draft.get('plan') as WorkplanHeader
          const next: WorkplanHeader = { ...header, calendar: { workingDays: op.workingDays ?? header.calendar.workingDays, holidays: op.holidays ?? header.calendar.holidays } }
          for (const key of ['projectStart', 'deadline'] as const) {
            const value = op[key]
            if (value === null) delete next[key]
            else if (value !== undefined) next[key] = value
          }
          return draft.set('plan', next)
        }
        case 'close_issue': {
          const header = draft.get('plan') as WorkplanHeader
          if (!header.issues.some((i) => i.id === op.id)) return `there is no issue ${op.id}`
          return draft.set('plan', { ...header, issues: header.issues.filter((i) => i.id !== op.id) })
        }
        case 'update_plan': {
          const { op: _op, ...fields } = op
          return draft.set('plan', { ...(draft.get('plan') as WorkplanHeader), ...fields })
        }
      }
    },
    validate(draft) {
      const tasks = tasksIn(draft)
      const broken = treeProblems(tasks)[0]
      if (broken) return [`the tasks are no longer a tree at ${broken.id}`]
      const problem = dependencyProblem(tasks, linksIn(draft), WORKPLAN_DEPENDENCY)
      if (!problem) return []
      if (problem.reason === 'circle') return [circleText(tasks, problem.circle)]
      const link = linksIn(draft).find((l) => 'linkId' in problem && l.id === problem.linkId)
      if (!link) return ['a task cannot depend on itself']
      return [`a task cannot depend on a task above or below it: ${named(tasks, link.to.id)} depends on ${named(tasks, link.from.id)}`]
    },
  }
}

export type WorkplanApplyResult =
  | { ok: true; plan: Workplan; changed: boolean }
  | { ok: false; stale: boolean; reasons: { index?: number; reason: string }[] }

/** All or none. The plan given is not changed; a batch that changes something raises the revision by one. */
export function applyWorkplanOperations(plan: Workplan, ops: readonly unknown[], options: { by: WorkplanAuthor; baseRevision?: number }): WorkplanApplyResult {
  if (options.baseRevision !== undefined && options.baseRevision !== plan.revision) {
    return { ok: false, stale: true, reasons: [{ reason: `the plan is at revision ${plan.revision}, not ${options.baseRevision}` }] }
  }
  const result = applyOperations<WorkplanItem, WorkplanOperation>(workplanItems(plan), ops as WorkplanOperation[], workplanRules(options.by))
  if (!result.ok) return { ok: false, stale: false, reasons: result.reasons }
  const { changed } = result
  if (!changed) return { ok: true, plan, changed }
  const next = workplanFromItems(result.items, plan.revision + 1)
  return { ok: true, plan: next, changed }
}

/** The status of every task: a leaf's own, a parent's from its children (dropped ones do not count). */
export function workplanStatuses(tasks: readonly WorkplanTask[]): Record<string, WorkplanStatus> {
  return rollUpTree<WorkplanTask, WorkplanStatus>(tasks, (t) => t.status, (children) => {
    const live = children.filter((s) => s !== 'dropped')
    if (live.length === 0) return 'dropped'
    if (live.every((s) => s === 'done')) return 'done'
    if (live.includes('doing')) return 'doing'
    if (live.includes('blocked')) return 'blocked'
    return live.includes('done') ? 'doing' : 'todo'
  })
}

/** Above this many tasks touched, a batch is shown before it is applied. */
export const PREVIEW_TASK_LIMIT = 5

export type PreviewReason = 'suggest' | 'removes' | 'done_task' | 'drawn_link' | 'many_tasks'

export interface WorkplanPreview {
  /** Empty when the batch may be applied at once. */
  reasons: PreviewReason[]
  /** The tasks added, changed, moved, removed or given other dependencies. Siblings that are only renumbered do not count. */
  touched: string[]
  removed: string[]
  /** Tasks that stay but lose every predecessor they had. */
  orphaned: string[]
}

/** What to show before `ops` are applied; `after` is the plan they give (applyWorkplanOperations). */
export function previewWorkplanChange(before: Workplan, ops: readonly WorkplanOperation[], after: Workplan, options: { suggest?: boolean } = {}): WorkplanPreview {
  const stays = new Set(after.tasks.map((t) => t.id))
  const removed = before.tasks.filter((t) => !stays.has(t.id)).map((t) => t.id)
  const touched = new Set<string>(removed)
  for (const op of ops) if (op.op === 'add_task' || op.op === 'update_task' || op.op === 'move_task') touched.add(op.id)

  const newLinks = new Map(after.links.map((l) => [l.id, l]))
  const oldLinks = new Map(before.links.map((l) => [l.id, l]))
  let drawnChanged = false
  let linkRemoved = false
  for (const linkId of new Set([...oldLinks.keys(), ...newLinks.keys()])) {
    const was = oldLinks.get(linkId)
    const is = newLinks.get(linkId)
    if (was && is && JSON.stringify(was) === JSON.stringify(is)) continue
    if (!is) linkRemoved = true
    if (was?.origin === 'drawn') drawnChanged = true
    for (const l of [was, is]) if (l) touched.add(l.from.id).add(l.to.id)
  }

  const held = (plan: Workplan) => new Set(leafDependencies(plan.tasks, plan.links, WORKPLAN_DEPENDENCY).map((d) => d.to))
  const heldAfter = held(after)
  const orphaned = [...held(before)].filter((t) => stays.has(t) && !heldAfter.has(t))

  const statuses = workplanStatuses(before.tasks)
  const reasons: PreviewReason[] = []
  if (options.suggest) reasons.push('suggest')
  if (removed.length > 0 || linkRemoved) reasons.push('removes')
  if ([...touched].some((t) => statuses[t] === 'done')) reasons.push('done_task')
  if (drawnChanged) reasons.push('drawn_link')
  if (touched.size > PREVIEW_TASK_LIMIT) reasons.push('many_tasks')
  return { reasons, touched: [...touched], removed, orphaned }
}

export type WorkplanCheck = 'overdue' | 'late' | 'deadline_missed' | 'no_estimate' | 'depends_on_dropped' | 'done_before_predecessor' | 'blocked_without_reason' | 'empty_summary'

/** One finding of a code check; the wording is the screen's. `other` is the predecessor concerned. */
export interface WorkplanFinding {
  check: WorkplanCheck
  taskId?: string
  other?: string
  /** Working days, for `overdue` and the two late checks. */
  days?: number
}

export interface WorkplanView {
  schedule: ScheduleResult
  numbers: Record<string, string>
  status: Record<string, WorkplanStatus>
  /** Leaves that can be started today. A blocked one is not among them. */
  ready: string[]
  findings: WorkplanFinding[]
}

function scheduleOptions(plan: Workplan, today: string): ScheduleOptions<WorkplanTask> {
  const parents = new Set(plan.tasks.map((t) => t.parentId))
  return {
    today,
    projectStart: plan.projectStart,
    deadline: plan.deadline,
    calendar: plan.calendar,
    lag: (l) => (l as WorkplanLink).lag,
    // A parent's own status, duration and actual dates are left over from before it had subtasks.
    task: (t) =>
      parents.has(t.id)
        ? { notBefore: t.notBefore, due: t.due }
        : { duration: t.duration, notBefore: t.notBefore, due: t.due, actualStart: t.actualStart, actualFinish: t.actualFinish, finished: t.status === 'done', dropped: t.status === 'dropped' },
  }
}

/** The operations that move unfinished past work to `today`, and the overdue tasks that have started and so stay. */
export function moveUnfinishedOps(plan: Workplan, today: string): { ops: WorkplanOperation[]; started: string[] } {
  const found = unfinishedToToday(plan.tasks, plan.links, WORKPLAN_DEPENDENCY, scheduleOptions(plan, today))
  return { ops: (found?.move ?? []).map((taskId) => ({ op: 'update_task', id: taskId, notBefore: today })), started: found?.started ?? [] }
}

/** Everything computed from a plan; never stored. `today` is a calendar day. */
export function workplanView(plan: Workplan, today: string): WorkplanView {
  const parents = new Set(plan.tasks.map((t) => t.parentId))
  const byId = new Map(plan.tasks.map((t) => [t.id, t]))
  const status = workplanStatuses(plan.tasks)
  const schedule = scheduleTree(plan.tasks, plan.links, WORKPLAN_DEPENDENCY, scheduleOptions(plan, today))

  const findings: WorkplanFinding[] = []
  for (const t of plan.tasks) {
    const leaf = !parents.has(t.id)
    if (!leaf && status[t.id] === 'dropped') findings.push({ check: 'empty_summary', taskId: t.id })
    if (!leaf || t.status === 'dropped') continue
    if (t.duration === undefined && t.status !== 'done') findings.push({ check: 'no_estimate', taskId: t.id })
    if (t.status === 'blocked' && !t.blockedReason?.trim()) findings.push({ check: 'blocked_without_reason', taskId: t.id })
  }
  const seen = new Set<string>()
  for (const d of leafDependencies(plan.tasks, plan.links, WORKPLAN_DEPENDENCY)) {
    const from = byId.get(d.from)!
    const to = byId.get(d.to)!
    const key = JSON.stringify([d.from, d.to])
    if (to.status === 'dropped' || seen.has(key)) continue
    seen.add(key)
    if (from.status === 'dropped') findings.push({ check: 'depends_on_dropped', taskId: d.to, other: d.from })
    else if (to.status === 'done' && from.status !== 'done') findings.push({ check: 'done_before_predecessor', taskId: d.to, other: d.from })
  }
  if (schedule.ok) {
    for (const [taskId, s] of Object.entries(schedule.tasks)) if (s.overdueBy !== undefined && !parents.has(taskId)) findings.push({ check: 'overdue', taskId, days: s.overdueBy })
    for (const [taskId, s] of Object.entries(schedule.tasks)) if (s.lateBy !== undefined) findings.push({ check: 'late', taskId, days: s.lateBy })
    if (schedule.lateBy !== undefined) findings.push({ check: 'deadline_missed', days: schedule.lateBy })
  }
  const ready = schedule.ok ? schedule.ready.filter((i) => byId.get(i)!.status !== 'blocked') : []
  return { schedule, numbers: numberTree(plan.tasks), status, ready, findings }
}
