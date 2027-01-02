// Plans in and out of files (plans/aielia_planner_plan.html, M3): Markdown outline and JSON both ways, CSV out. The text mechanics are the
// shared tree_exchange part; here are this app's keys, columns and words. Imported text is untrusted: it only becomes field values, and a
// file that cannot be read is refused whole, with the line. Pure: no node:* and no DOM imports.
import { messages } from '@buildaharness/runtime/i18n'
import { dependencyProblem, escapeMarkdownText, flattenTree, freshIds, nextNumberedId, numberTree, readJsonText, readMarkdownList, treeFromDepths, writeCsv, writeMarkdownList } from '@buildaharness/runtime'
import type { ListEntry, ListField, MarkdownListRefusal } from '@buildaharness/runtime'
import { createWorkplan, DaySchema, DurationSchema, LagSchema, readWorkplan, WORKPLAN_DEPENDENCY, WorkplanStatusSchema } from './model.js'
import type { Workplan, WorkplanLink, WorkplanTask } from './model.js'
import { workplanView } from './operations.js'

export type WorkplanImportResult = { ok: true; plan: Workplan } | { ok: false; reason: string; line?: number }

const KEYS = {
  header: ['goal', 'done means', 'project start', 'deadline', 'working days', 'holidays'],
  item: ['status', 'duration', 'not before', 'due', 'started', 'finished', 'owner', 'done when', 'blocked reason', 'notes', 'origin', 'after'],
  text: 'notes',
} as const

const WEEK = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
const DATES = { 'not before': 'notBefore', due: 'due', started: 'actualStart', finished: 'actualFinish' } as const
const TEXTS = { owner: 'owner', 'blocked reason': 'blockedReason' } as const
const REFUSALS: Record<MarkdownListRefusal, string> = {
  unreadable_line: 'this line is neither a task ("- title") nor a known "key: value" line',
  bad_indent: 'this task is indented to a level no task above it has',
}

const numberOrder = (a: { number: string }, b: { number: string }): number => a.number.localeCompare(b.number, 'en', { numeric: true })
const escapeReason = (text: string): string => text.replace(/\\/g, '\\\\').replace(/\r\n?|\n/g, '\\n')
const unescapeReason = (text: string): string => text.replace(/\\([\\n])/g, (_, c: string) => (c === 'n' ? '\n' : '\\'))

/** The links into each task, as "number", "lag" and the rest, in outline order of the earlier task. */
function predecessors(plan: Workplan, numbers: Record<string, string>): Map<string, { number: string; link: WorkplanLink }[]> {
  const out = new Map<string, { number: string; link: WorkplanLink }[]>()
  for (const link of plan.links) out.set(link.to.id, [...(out.get(link.to.id) ?? []), { number: numbers[link.from.id]!, link }])
  for (const list of out.values()) list.sort(numberOrder)
  return out
}

/** The plan as a nested list: tree, dependencies, durations and every task field. The record and the issues are only in JSON. */
export function exportWorkplanMarkdown(plan: Workplan): string {
  const numbers = numberTree(plan.tasks)
  const before = predecessors(plan, numbers)
  const header: ListField[] = []
  const add = (to: ListField[], key: string, value: string | undefined) => {
    if (value) to.push({ key, value })
  }
  add(header, 'goal', plan.goal)
  add(header, 'done means', plan.doneMeans)
  add(header, 'project start', plan.projectStart)
  add(header, 'deadline', plan.deadline)
  add(header, 'working days', plan.calendar.workingDays.map((d) => WEEK[d]).join(', '))
  add(header, 'holidays', plan.calendar.holidays.join(', '))
  const entries = flattenTree(plan.tasks).map(({ item: task, depth }): ListEntry => {
    const fields: ListField[] = []
    if (task.status !== 'todo' && task.status !== 'done') add(fields, 'status', task.status)
    if (task.duration !== undefined) add(fields, 'duration', `${task.duration}d${task.durationGuess ? ' (guess)' : ''}`)
    for (const [key, field] of Object.entries(DATES)) add(fields, key, task[field])
    for (const [key, field] of Object.entries(TEXTS)) add(fields, key, task[field])
    add(fields, 'done when', task.doneWhen)
    add(fields, 'notes', task.notes)
    if (task.origin === 'model') add(fields, 'origin', 'model')
    for (const { number, link } of before.get(task.id) ?? []) {
      const lag = link.lag ? ` lag ${link.lag}` : ''
      const proposed = link.origin === 'proposed' ? ' proposed' : ''
      add(fields, 'after', `${number}${lag}${proposed}${link.reason ? `: ${escapeReason(link.reason)}` : ''}`)
    }
    return { title: task.title, depth, checked: task.status === 'done', fields }
  })
  return writeMarkdownList({ heading: plan.title, header, entries })
}

const english = {
  todo: 'To do',
  doing: 'In progress',
  blocked: 'Blocked',
  done: 'Done',
  dropped: 'Dropped',
  plan: 'Plan',
  goal: 'Goal',
  doneMeans: 'Done means',
  projectStart: 'Project start',
  deadline: 'Deadline',
  tasks: 'Tasks',
  colTask: 'Task',
  colStatus: 'Status',
  colDays: 'Days',
  colStart: 'Start',
  colFinish: 'Finish',
  colOwner: 'Owner',
  colAfter: 'After',
  notes: 'Notes',
  noteDue: 'Due',
  noteBlocked: 'Blocked',
  noteDoneWhen: 'Done when',
  decisions: 'Decisions',
  constraints: 'Constraints',
  assumptions: 'Assumptions',
  openQuestions: 'Open questions',
  issues: 'Issues',
}
const t = messages('aielia.plan-document', english)

const statusWords = (): Record<string, string> => ({ todo: t('todo'), doing: t('doing'), blocked: t('blocked'), done: t('done'), dropped: t('dropped') })
/** Text for one table cell or list line: it stays on its line and cannot start a column. */
const oneLine = (text: string | undefined): string => escapeMarkdownText((text ?? '').replace(/\s*\n\s*/g, ' ')).trim()

/**
 * The plan as a document to read or hand on (PDF, Word, web page): the tasks as a table, then their notes, the record and the open
 * issues. Not read back by `importWorkplan`; the outline above and JSON are.
 */
export function planDocumentMarkdown(plan: Workplan, today: string): string {
  const view = workplanView(plan, today)
  const before = predecessors(plan, view.numbers)
  const scheduled = view.schedule.ok ? view.schedule.tasks : {}
  const parents = new Set(plan.tasks.map((t) => t.parentId))
  const tasks = flattenTree(plan.tasks).map(({ item }) => item)
  const out: string[] = [`# ${oneLine(plan.title) || t('plan')}`, '']
  const facts = [[t('goal'), plan.goal], [t('doneMeans'), plan.doneMeans], [t('projectStart'), plan.projectStart], [t('deadline'), plan.deadline]] as const
  for (const [name, value] of facts) if (value) out.push(`- **${name}:** ${oneLine(value)}`)
  if (tasks.length > 0) {
    out.push('', `## ${t('tasks')}`, '', `| # | ${[t('colTask'), t('colStatus'), t('colDays'), t('colStart'), t('colFinish'), t('colOwner'), t('colAfter')].join(' | ')} |`, '| - | - | - | - | - | - | - | - |')
    for (const task of tasks) {
      const days = parents.has(task.id) ? scheduled[task.id]?.duration : task.duration
      const after = (before.get(task.id) ?? []).map(({ number }) => number).join(', ')
      out.push(`| ${[view.numbers[task.id], oneLine(task.title), statusWords()[view.status[task.id]!] ?? '', days ?? '', scheduled[task.id]?.start ?? '', scheduled[task.id]?.finish ?? '', oneLine(task.owner), after].join(' | ')} |`)
    }
  }
  const noted = tasks.filter((t) => t.doneWhen || t.notes || t.blockedReason || t.due)
  if (noted.length > 0) {
    out.push('', `## ${t('notes')}`)
    for (const task of noted) {
      out.push('', `### ${view.numbers[task.id]} ${oneLine(task.title)}`, '')
      if (task.due) out.push(`- **${t('noteDue')}:** ${task.due}`)
      if (task.blockedReason) out.push(`- **${t('noteBlocked')}:** ${oneLine(task.blockedReason)}`)
      if (task.doneWhen) out.push(`- **${t('noteDoneWhen')}:** ${oneLine(task.doneWhen)}`)
      if (task.notes) out.push('', task.notes.trim())
    }
  }
  const lists = [[t('decisions'), plan.record.decisions], [t('constraints'), plan.record.constraints], [t('assumptions'), plan.record.assumptions], [t('openQuestions'), plan.record.questions], [t('issues'), plan.issues.filter((i) => !i.dismissed)]] as const
  for (const [title, entries] of lists) if (entries.length > 0) out.push('', `## ${title}`, '', ...entries.map((e) => `- ${oneLine(e.text)}`))
  return `${out.join('\n')}\n`
}

/** The stored record itself, which `importWorkplan` reads back. */
export function exportWorkplanJson(plan: Workplan): string {
  return `${JSON.stringify(plan, null, 2)}\n`
}

const CSV_COLUMNS = ['number', 'title', 'status', 'duration', 'start', 'finish', 'not before', 'due', 'started', 'finished', 'owner', 'after', 'done when', 'notes']

/** One row per task in outline order. `start` and `finish` are computed for `today`, and empty when there is no schedule. */
export function exportWorkplanCsv(plan: Workplan, today: string): string {
  const view = workplanView(plan, today)
  const before = predecessors(plan, view.numbers)
  const scheduled = view.schedule.ok ? view.schedule.tasks : {}
  const parents = new Set(plan.tasks.map((t) => t.parentId))
  const rows = flattenTree(plan.tasks).map(({ item: task }) => {
    const leaf = !parents.has(task.id)
    return [
      view.numbers[task.id],
      task.title,
      view.status[task.id],
      leaf ? task.duration : scheduled[task.id]?.duration,
      scheduled[task.id]?.start,
      scheduled[task.id]?.finish,
      task.notBefore,
      task.due,
      leaf ? task.actualStart : undefined,
      leaf ? task.actualFinish : undefined,
      task.owner,
      (before.get(task.id) ?? []).map(({ number, link }) => (link.lag ? `${number} lag ${link.lag}` : number)).join('; '),
      task.doneWhen,
      task.notes,
    ]
  })
  return writeCsv(CSV_COLUMNS, rows)
}

class Refused extends Error {
  constructor(
    reason: string,
    readonly line: number | undefined,
  ) {
    super(reason)
  }
}

function day(field: ListField): string {
  if (!DaySchema.safeParse(field.value).success) throw new Refused(`"${field.key}" needs a day written YYYY-MM-DD`, field.line)
  return field.value
}

function headerInto(plan: Workplan, field: ListField): void {
  const parts = field.value.split(',').map((p) => p.trim()).filter(Boolean)
  if (field.key === 'goal') plan.goal = field.value
  else if (field.key === 'done means') plan.doneMeans = field.value
  else if (field.key === 'project start') plan.projectStart = day(field)
  else if (field.key === 'deadline') plan.deadline = day(field)
  else if (field.key === 'holidays') plan.calendar.holidays = parts.map((value) => day({ ...field, value }))
  else {
    const days = parts.map((p) => WEEK.indexOf(p.slice(0, 3).toLowerCase()))
    if (!days.length || days.includes(-1)) throw new Refused('"working days" needs day names such as "mon, tue"', field.line)
    plan.calendar.workingDays = [...new Set(days)].sort()
  }
}

/** A task field from one line under it; `after` is read once every task has a number. */
function fieldInto(task: WorkplanTask, field: ListField): void {
  const { key, value, line } = field
  if (key === 'status') {
    const status = WorkplanStatusSchema.safeParse(value.toLowerCase())
    if (!status.success) throw new Refused(`"${value}" is not a status (${WorkplanStatusSchema.options.join(', ')})`, line)
    task.status = status.data
  } else if (key === 'duration') {
    const match = /^(\d+)\s*(?:d|days?)?(\s*\(guess\))?$/i.exec(value)
    const duration = DurationSchema.safeParse(match ? Number(match[1]) : undefined)
    if (!duration.success) throw new Refused('"duration" needs a number of working days, such as "3d"', line)
    task.duration = duration.data
    if (match![2]) task.durationGuess = true
  } else if (key in DATES) task[DATES[key as keyof typeof DATES]] = day(field)
  else if (key in TEXTS) task[TEXTS[key as keyof typeof TEXTS]] = value
  else if (key === 'done when') task.doneWhen = task.doneWhen ? `${task.doneWhen}\n${value}` : value
  else if (key === 'notes') task.notes = task.notes ? `${task.notes}\n${value}` : value
  else if (key === 'origin') task.origin = value.toLowerCase() === 'model' ? 'model' : 'person'
}

const AFTER = /^(\d+(?:\.\d+)*)(?:\s+lag\s+([+-]?\d+))?(\s+proposed)?\s*(?::\s*(.*))?$/i

function fromMarkdown(text: string, planId: string): Workplan {
  const read = readMarkdownList(text, KEYS)
  if (!read.ok) throw new Refused(REFUSALS[read.reason], read.line)
  if (!read.heading && read.header.length === 0 && read.entries.length === 0) throw new Refused('there is no plan in this file', undefined)
  const plan = createWorkplan(planId, read.heading ?? '')
  for (const field of read.header) headerInto(plan, field)
  const ids = read.entries.map((_, i) => `t${i + 1}`)
  const placed = treeFromDepths(read.entries.map((e) => e.depth), ids)
  plan.tasks = read.entries.map((entry, i) => {
    const task: WorkplanTask = { ...placed[i]!, title: entry.title, notes: '', doneWhen: '', status: entry.checked ? 'done' : 'todo', origin: 'person' }
    for (const field of entry.fields) fieldInto(task, field)
    return task
  })
  const byNumber = new Map(Object.entries(numberTree(plan.tasks)).map(([id, number]) => [number, id]))
  read.entries.forEach((entry, i) => {
    for (const field of entry.fields.filter((f) => f.key === 'after')) {
      const match = AFTER.exec(field.value)
      if (!match) throw new Refused('"after" needs a task number, such as "after: 1.2 lag 3: why"', field.line)
      const from = byNumber.get(match[1]!)
      if (!from) throw new Refused(`there is no task number ${match[1]}`, field.line)
      const lag = LagSchema.safeParse(Number(match[2] ?? 0))
      if (!lag.success) throw new Refused('that lag is too large', field.line)
      plan.links.push({
        id: `l${plan.links.length + 1}`,
        kind: 'depends',
        from: { type: 'task', id: from },
        to: { type: 'task', id: ids[i]! },
        origin: match[3] ? 'proposed' : 'drawn',
        lag: lag.data,
        ...(match[4] && { reason: unescapeReason(match[4]) }),
      })
      const problem = dependencyProblem(plan.tasks, plan.links, WORKPLAN_DEPENDENCY)
      if (problem) throw new Refused(problem.reason === 'circle' ? 'this dependency would make a circle' : 'a task cannot wait for itself or for a task above or below it', field.line)
    }
  })
  return plan
}

function fromJson(text: string, planId: string): Workplan {
  const parsed = readJsonText(text)
  if (!parsed.ok) throw new Refused('this is not valid JSON', parsed.line)
  const read = readWorkplan(parsed.value)
  if (!read.ok) throw new Refused(read.reason, undefined)
  return { ...read.value, id: planId, revision: 0 }
}

/** A file's text as a new plan with the id given, or why it cannot be read. Nothing is read partly. */
export function importWorkplan(text: string, format: 'markdown' | 'json', planId: string): WorkplanImportResult {
  try {
    const plan = format === 'json' ? fromJson(text, planId) : fromMarkdown(text, planId)
    const read = readWorkplan(plan)
    return read.ok ? { ok: true, plan: read.value } : { ok: false, reason: read.reason }
  } catch (e) {
    if (!(e instanceof Refused)) throw e
    return { ok: false, reason: e.message, ...(e.line !== undefined && { line: e.line }) }
  }
}

/**
 * `source`'s tasks, links, record entries and issues added after what `target` has; an id `target` already uses is replaced. The plan's own
 * fields (title, goal, dates, calendar) stay `target`'s.
 */
export function appendWorkplan(target: Workplan, source: Workplan): Workplan {
  const ids = (from: readonly { id: string }[], into: readonly { id: string }[], prefix: string) =>
    freshIds(from.map((x) => x.id), into.map((x) => x.id), (used) => nextNumberedId(used, (n) => `${prefix}${n}`))
  const tasks = ids(source.tasks, target.tasks, 't')
  const links = ids(source.links, target.links, 'l')
  const tops = target.tasks.filter((t) => t.parentId === undefined).length
  const record = { ...target.record }
  for (const list of Object.keys(record) as (keyof Workplan['record'])[]) {
    const entries = ids(source.record[list], target.record[list], list[0]!)
    record[list] = [...target.record[list], ...source.record[list].map((e) => ({ ...e, id: entries.get(e.id)! }))]
  }
  const issues = ids(source.issues, target.issues, 'i')
  return {
    ...target,
    tasks: [
      ...target.tasks,
      ...source.tasks.map((t) => (t.parentId === undefined ? { ...t, id: tasks.get(t.id)!, order: tops + t.order } : { ...t, id: tasks.get(t.id)!, parentId: tasks.get(t.parentId)! })),
    ],
    links: [...target.links, ...source.links.map((l) => ({ ...l, id: links.get(l.id)!, from: { ...l.from, id: tasks.get(l.from.id)! }, to: { ...l.to, id: tasks.get(l.to.id)! } }))],
    record,
    issues: [...target.issues, ...source.issues.map(({ ops: _ops, about: _about, ...i }) => ({ ...i, id: issues.get(i.id)!, taskIds: i.taskIds.map((t) => tasks.get(t) ?? t) }))],
  }
}
