// The plan as a model reads it (plans/aielia_planner_plan.html, 6.1 step 3): a budgeted text of the outline, the detail of the selected
// task, its neighbours and the flagged tasks, the computed schedule and the record. The ids are the stored ones, so they are stable and are
// the ids the operations take. Everything a person or a file typed sits in one untrusted block; only counts and omissions stand outside it.
// The budget is in characters. The selected and flagged tasks are never left out: when their lines do not fit, their ids are listed.
// Pure: no node:* and no DOM imports.
import { flattenTree, leafDependencies, wrapUntrusted } from '@buildaharness/runtime'
import { WORKPLAN_DEPENDENCY } from './model.js'
import type { Workplan, WorkplanTask } from './model.js'
import { workplanView } from './operations.js'

export const PLAN_CONTEXT_BUDGET_CHARS = 24_000
/** Below this the header and the omission notes alone would not fit. */
export const PLAN_CONTEXT_MIN_CHARS = 2_000

export interface PlanContextOptions {
  /** A calendar day, for the schedule and the checks. */
  today: string
  selectedId?: string
  budgetChars?: number
}

export interface PlanContext {
  text: string
  /** Tasks with their own outline line; detail blocks; and the tasks of `listed`, which are named by id only. */
  shown: string[]
  detailed: string[]
  listed: string[]
  omitted: { tasks: number; details: number; record: number; issues: number }
}

const TITLE_CHARS = 80
const SELECTED_TITLE_CHARS = 200
const TEXT_CHARS = 600
/** Held back for the lines that say what was left out, and the wrapper. */
const NOTES_CHARS = 600

/** One line, so typed text cannot pass for another task or a heading. */
function line(text: string, max: number): string {
  const flat = text.split(/\s+/).filter(Boolean).join(' ')
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat
}

export function renderPlanContext(plan: Workplan, options: PlanContextOptions): PlanContext {
  const budget = Math.max(options.budgetChars ?? PLAN_CONTEXT_BUDGET_CHARS, PLAN_CONTEXT_MIN_CHARS)
  const view = workplanView(plan, options.today)
  const schedule = view.schedule.ok ? view.schedule : undefined
  const order = flattenTree(plan.tasks)
  const byId = new Map(plan.tasks.map((t) => [t.id, t]))
  const parents = new Set(plan.tasks.map((t) => t.parentId))
  const selected = options.selectedId !== undefined ? byId.get(options.selectedId) : undefined

  const flags = new Map<string, string[]>()
  const flag = (taskId: string, what: string) => {
    if (byId.has(taskId)) flags.set(taskId, [...(flags.get(taskId) ?? []), what])
  }
  for (const f of view.findings) if (f.taskId) flag(f.taskId, f.days !== undefined ? `${f.check} by ${f.days}d` : f.other ? `${f.check} ${f.other}` : f.check)
  const openIssues = plan.issues.filter((i) => !i.dismissed)
  for (const issue of openIssues) for (const taskId of issue.taskIds) flag(taskId, `issue ${issue.id}`)

  const before = new Map<string, Workplan['links']>()
  const after = new Map<string, string[]>()
  for (const l of plan.links) {
    before.set(l.to.id, [...(before.get(l.to.id) ?? []), l])
    after.set(l.from.id, [...(after.get(l.from.id) ?? []), l.to.id])
  }

  const neighbours = new Set<string>()
  if (selected) {
    if (selected.parentId !== undefined) neighbours.add(selected.parentId)
    for (const t of plan.tasks) if (t.parentId === selected.id) neighbours.add(t.id)
    for (const l of before.get(selected.id) ?? []) neighbours.add(l.from.id)
    for (const id of after.get(selected.id) ?? []) neighbours.add(id)
    // What it waits for through a link on a parent.
    for (const d of leafDependencies(plan.tasks, plan.links, WORKPLAN_DEPENDENCY)) {
      if (d.to === selected.id) neighbours.add(d.from)
      if (d.from === selected.id) neighbours.add(d.to)
    }
    neighbours.delete(selected.id)
  }

  const outlineLine = (t: WorkplanTask, depth: number): string => {
    const s = schedule?.tasks[t.id]
    const parts: string[] = [view.status[t.id]!]
    const duration = parents.has(t.id) ? s?.duration : t.duration
    if (duration !== undefined) parts.push(`${duration}d${t.durationGuess && !parents.has(t.id) ? ' (guess)' : ''}`)
    const needs = (before.get(t.id) ?? []).map((l) => `${l.from.id}${l.lag ? `${l.lag > 0 ? '+' : ''}${l.lag}` : ''}${l.origin === 'proposed' ? ' (proposed)' : ''}`)
    if (needs.length > 0) parts.push(`after ${needs.join(', ')}`)
    if (s?.start && s.finish) parts.push(`${s.start}..${s.finish}`)
    else if (s) parts.push(`day ${s.startDay}..${s.finishDay}`)
    if (s && s.slack <= 0) parts.push('critical')
    parts.push(...(flags.get(t.id) ?? []))
    const title = line(t.title, t === selected ? SELECTED_TITLE_CHARS : TITLE_CHARS)
    return `${'  '.repeat(Math.min(depth, 8))}${view.numbers[t.id]} [${t.id}] ${title} (${parts.join('; ')})${t === selected ? ' <- selected' : ''}`
  }

  const detailBlock = (t: WorkplanTask): string => {
    const s = schedule?.tasks[t.id]
    const rows: (string | false | undefined)[] = [
      `[${t.id}] ${line(t.title, SELECTED_TITLE_CHARS)}`,
      t.notes.trim() !== '' && `  notes: ${line(t.notes, TEXT_CHARS)}`,
      t.doneWhen.trim() !== '' && `  done when: ${line(t.doneWhen, TEXT_CHARS)}`,
      t.owner !== undefined && `  owner: ${line(t.owner, TITLE_CHARS)}`,
      t.status === 'blocked' && t.blockedReason !== undefined && `  blocked: ${line(t.blockedReason, TEXT_CHARS)}`,
      (t.notBefore !== undefined || t.due !== undefined) && `  ${[t.notBefore && `not before ${t.notBefore}`, t.due && `due ${t.due}`].filter(Boolean).join(', ')}`,
      (t.actualStart !== undefined || t.actualFinish !== undefined) && `  ${[t.actualStart && `started ${t.actualStart}`, t.actualFinish && `finished ${t.actualFinish}`].filter(Boolean).join(', ')}`,
      s !== undefined && `  slack: ${s.slack}d`,
      ...(before.get(t.id) ?? []).map((l) => `  depends on ${l.from.id} (link ${l.id}${l.lag ? `, lag ${l.lag}` : ''})${l.reason ? `: ${line(l.reason, TITLE_CHARS * 2)}` : ''}`),
      after.has(t.id) && `  blocks: ${after.get(t.id)!.join(', ')}`,
    ]
    return rows.filter(Boolean).join('\n')
  }

  const head = [
    `title: ${line(plan.title, SELECTED_TITLE_CHARS)}`,
    plan.goal.trim() !== '' && `goal: ${line(plan.goal, TEXT_CHARS)}`,
    plan.doneMeans.trim() !== '' && `done means: ${line(plan.doneMeans, TEXT_CHARS)}`,
    `today: ${options.today}; project start: ${plan.projectStart ?? 'not set'}; deadline: ${plan.deadline ?? 'none'}`,
    `working days (0 = Sunday): ${plan.calendar.workingDays.join(',')}${plan.calendar.holidays.length > 0 ? `; holidays: ${line(plan.calendar.holidays.join(', '), TEXT_CHARS / 2)}` : ''}`,
    schedule
      ? `computed: ${schedule.finish ? `ends ${schedule.finish}` : `${schedule.finishDay} working days`}${schedule.lateBy !== undefined ? `; ${schedule.lateBy}d past the deadline` : ''}; ready now: ${line(view.ready.join(', ') || 'none', TEXT_CHARS / 2)}`
      : 'computed: no schedule',
    `tasks: ${plan.tasks.length}`,
  ].filter(Boolean) as string[]

  const size = (text: string) => text.length + 1
  const lines = new Map<string, string>()
  const details = new Map<string, string>()
  const required = order.filter(({ item }) => item === selected || flags.has(item.id))
  // Every required task costs at least its id until it has a line of its own.
  let pending = required.reduce((n, { item }) => n + item.id.length + 2, 0)
  let used = head.reduce((n, l) => n + size(l), 0) + NOTES_CHARS
  const fits = (text: string, freed = 0) => used + size(text) + pending - freed <= budget

  const depthOf = new Map(order.map(({ item, depth }) => [item.id, depth]))
  const addLine = (t: WorkplanTask) => {
    if (lines.has(t.id)) return
    const text = outlineLine(t, depthOf.get(t.id)!)
    const freed = t === selected || flags.has(t.id) ? t.id.length + 2 : 0
    if (!fits(text, freed)) return
    lines.set(t.id, text)
    used += size(text)
    pending -= freed
  }
  // A detail only for a task that has its line, so it can be placed in the outline.
  const addDetail = (t: WorkplanTask) => {
    if (details.has(t.id) || !lines.has(t.id)) return
    const text = detailBlock(t)
    if (!fits(text)) return
    details.set(t.id, text)
    used += size(text)
  }

  if (selected) {
    addLine(selected)
    addDetail(selected)
  }
  for (const { item } of required) addLine(item)

  // The record, what binds first; within a list the newest entries are kept.
  const record: string[] = []
  let recordOmitted = 0
  for (const name of ['constraints', 'decisions', 'assumptions', 'questions'] as const) {
    const kept: string[] = []
    for (const entry of [...plan.record[name]].reverse()) {
      const text = `- [${entry.id}] ${line(entry.text, TEXT_CHARS / 2)}`
      if (!fits(`${name}:\n${text}`)) recordOmitted += 1
      else {
        kept.unshift(text)
        used += size(text)
      }
    }
    if (kept.length > 0) {
      record.push(`${name}:`, ...kept)
      used += name.length + 2
    }
  }
  const issues: string[] = []
  let issuesOmitted = 0
  for (const issue of openIssues) {
    const text = `- [${issue.id}] (${issue.taskIds.join(', ') || 'the plan'}) ${line(issue.text, TEXT_CHARS / 2)}`
    if (!fits(text)) issuesOmitted += 1
    else {
      issues.push(text)
      used += size(text)
    }
  }

  const near = order.filter(({ item }) => neighbours.has(item.id)).map(({ item }) => item)
  for (const t of near) {
    addLine(t)
    addDetail(t)
  }
  for (const { item } of order) addLine(item)
  for (const { item } of required) addDetail(item)

  const shown = order.filter(({ item }) => lines.has(item.id)).map(({ item }) => item.id)
  const listed = required.filter(({ item }) => !lines.has(item.id)).map(({ item }) => item.id)
  const detailed = order.filter(({ item }) => details.has(item.id)).map(({ item }) => item.id)
  const wantedDetails = new Set([...required.map(({ item }) => item.id), ...neighbours])
  const omitted = {
    tasks: plan.tasks.length - shown.length,
    details: [...wantedDetails].filter((id) => !details.has(id)).length,
    record: recordOmitted,
    issues: issuesOmitted,
  }

  const body = [
    ...head,
    '',
    'OUTLINE (number [id] title (status; duration; after; dates; flags))',
    ...shown.map((id) => lines.get(id)!),
    ...(listed.length > 0 ? [`also selected or flagged, by id only: ${listed.join(', ')}`] : []),
    ...(detailed.length > 0 ? ['', 'DETAIL', ...detailed.map((id) => details.get(id)!)] : []),
    ...(record.length > 0 ? ['', 'RECORD', ...record] : []),
    ...(issues.length > 0 ? ['', 'OPEN ISSUES', ...issues] : []),
  ].join('\n')

  const left = [
    omitted.tasks > 0 && `${omitted.tasks} of ${plan.tasks.length} tasks have no outline line here`,
    omitted.details > 0 && `${omitted.details} selected, neighbouring or flagged tasks are shown without detail`,
    omitted.record > 0 && `${omitted.record} record entries are not shown`,
    omitted.issues > 0 && `${omitted.issues} open issues are not shown`,
  ].filter(Boolean)
  const note = left.length > 0 ? `\nLeft out to fit: ${left.join('; ')}. The plan holds more than this text; do not treat it as complete.` : ''
  return { text: `${wrapUntrusted(body)}${note}`, shown, detailed, listed, omitted }
}
