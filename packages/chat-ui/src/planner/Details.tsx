import { t } from '../messages/plan'
import { useEffect, useRef, useState } from 'react'
import { SAVES_ON_LEAVE } from './leave-save'
import { useLeaveField } from '../shared-ui/drafts'
import { StaleDraft } from '../shared-ui/StaleDraft'
import { planToday, WORKPLAN_DEPENDENCY, workplanView, type PlanToday, type Workplan, type WorkplanFinding, type WorkplanLink, type WorkplanOperation, type WorkplanStatus, type WorkplanTask, type WorkplanView } from '@buildaharness/aielia'
import { checkDependency, outlineRows } from '@buildaharness/runtime'
import { IconButton } from '../shared-ui/icons'
import { localDay } from '../shared-ui/dates'
import { shortDay, STATUS_WORDS } from './Outline'
import { keepFocus } from './keep-focus'

/** Makes one change by hand, as one undo step; `false` when it was refused. */
export type Edit = (label: string, ops: WorkplanOperation[]) => Promise<boolean>

const weekdays = (): string[] => [t('daySun'), t('dayMon'), t('dayTue'), t('dayWed'), t('dayThu'), t('dayFri'), t('daySat')]
const FIRST_MONDAY = [1, 2, 3, 4, 5, 6, 0]

const titleOf = (task: WorkplanTask | undefined): string => task?.title.trim() || t('untitledTask')
const nameOf = (plan: Workplan, view: WorkplanView, id: string): string => `${view.numbers[id]} ${titleOf(plan.tasks.find((t) => t.id === id))}`
const days = (n: number): string => t('nWorkingDays', { count: n })

/** The line under the title: when the plan ends, how much is late and how much can be started. */
export function headline(plan: Workplan, today = localDay()): string {
  const view = workplanView(plan, today)
  if (plan.tasks.length === 0 || !view.schedule.ok) return ''
  const overdue = view.findings.filter((f) => f.check === 'overdue').length
  const late = view.findings.filter((f) => f.check === 'late').length
  const { finish, finishDay, lateBy, spare } = view.schedule
  const day = plan.deadline ? shortDay(plan.deadline) : ''
  // With work overdue the computed end and the room to spare no longer hold: they are said as what was planned.
  const room = lateBy !== undefined ? (day ? t('daysPastDeadline', { days: days(lateBy), day }) : t('daysPast', { days: days(lateBy) })) : spare === undefined ? '' : overdue ? t('deadlineOn', { day }) : spare === 0 ? t('onDeadline', { day }) : t('daysToSpare', { days: days(spare), day })
  const ends = overdue ? t('plannedEnd') : t('ends')
  return [finish ? `${ends} ${shortDay(finish)}` : t('endsDay', { ends, day: finishDay }), room, overdue ? t('countOverdue', { count: overdue }) : '', late ? t('countLate', { count: late }) : '', t('countReady', { count: view.ready.length })].filter(Boolean).join(' · ')
}

/** Why `from` cannot be made a predecessor of `to`, or nothing when it can. */
export function refusal(plan: Workplan, view: WorkplanView, from: string, to: string): string | undefined {
  if (plan.links.some((l) => l.from.id === from && l.to.id === to)) return t('alreadyLinked')
  const check = checkDependency(plan.tasks, plan.links, WORKPLAN_DEPENDENCY, from, to)
  if (check.ok) return undefined
  if (check.reason === 'circle') return t('wouldCircle', { tasks: check.circle.map((c) => nameOf(plan, view, c)).join(' → ') })
  if (check.reason === 'ancestor') return t('aboveOrBelow')
  return t('isThisTask')
}

interface BoxProps {
  /** Names the plan, the item and the field: what is typed is kept under it. */
  id: string
  value: string
  label: string
  onSave: (text: string) => void
  type?: 'text' | 'date' | 'number'
  lines?: number
  /** A shorter label to show; the full one still names the field. */
  shown?: string
}

/** A labelled field saved on leaving it; Enter in a one-line one saves it and stays. */
function Box(p: BoxProps): React.JSX.Element {
  return <KeyedBox key={p.id} {...p} />
}

function KeyedBox({ id, value, label, onSave, type = 'text', lines, shown = label }: BoxProps): React.JSX.Element {
  const field = useLeaveField(id, value, onSave)
  const common = { [SAVES_ON_LEAVE]: true, value: field.text, 'aria-label': label, onBlur: field.commit, onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => field.set(e.target.value) }
  return (
    <label className="details__field">
      <span>{shown}</span>
      {lines ? <textarea rows={lines} {...common} /> : <input type={type} {...common} onKeyDown={(e) => { if (e.key === 'Enter') field.commit() }} />}
      {field.stale && <StaleDraft saved={value} focused typed={field.text} onKeepMine={field.keepMine} onUseSaved={field.revert} />}
    </label>
  )
}

/** Every field of one task, with what it depends on and what it blocks. */
export function TaskDetails({ plan, taskId, edit, onClose, onArticle, today = localDay() }: { plan: Workplan; taskId: string; edit: Edit; onClose: () => void; /** Opens the task's Write article, starting one if it has none. Absent where Write cannot be reached. */ onArticle?: (task: WorkplanTask) => void; today?: string }): React.JSX.Element | null {
  const task = plan.tasks.find((t) => t.id === taskId)
  // Empty optional fields wait behind one line until they are asked for.
  const [all, setAll] = useState(false)
  const section = useRef<HTMLElement>(null)
  useEffect(() => {
    if (all) Array.from(section.current?.querySelectorAll<HTMLInputElement>('[data-optional] input, [data-optional] textarea') ?? []).find((el) => !el.value)?.focus()
  }, [all])
  if (!task) return null
  const view = workplanView(plan, today)
  const parent = plan.tasks.some((t) => t.parentId === task.id)
  const set = (label: string, fields: Omit<Extract<WorkplanOperation, { op: 'update_task' }>, 'op' | 'id'>): Promise<boolean> => edit(label, [{ op: 'update_task', id: task.id, ...fields }])
  const at = (field: string): string => `plan:${plan.id}:task:${task.id}:${field}`
  const optional = (value: string | undefined, box: React.JSX.Element) => (all || value ? <div data-optional>{box}</div> : null)
  const day = (key: 'notBefore' | 'due' | 'actualStart' | 'actualFinish', label: string) => optional(task[key], <Box id={at(key)} type="date" label={label} value={task[key] ?? ''} onSave={(v) => set(`set ${label.toLowerCase()}`, { [key]: v || null })} />)
  const hidden = !all && [task.notBefore, task.due, task.owner, task.doneWhen, task.notes, ...(parent ? [] : [task.actualStart, task.actualFinish])].some((v) => !v)

  // Links written on a task above this one hold it too.
  const above: WorkplanLink[] = []
  for (let at = task.parentId; at !== undefined; at = plan.tasks.find((t) => t.id === at)?.parentId) above.push(...plan.links.filter((l) => l.to.id === at))

  return (
    <section ref={section} className="details" aria-label={t('task', { number: view.numbers[task.id] })}>
      <div className="details__head">
        <h3>{t('task2')}{' '}{nameOf(plan, view, task.id)}</h3>
        <IconButton label={t('closeDetails')} icon="close" onClick={onClose} />
      </div>
      <Box id={at('title')} label={t('title')} value={task.title} onSave={(title) => set('rename task', { title })} />
      <div className="details__grid">
        {parent ? <p className="write__muted">{t('statusDurationAndActualDates', { status: STATUS_WORDS[view.status[task.id]!] })}</p> : (
          <>
            <label className="details__field">
              <span>{t('status')}</span>
              <select value={task.status} onChange={(e) => set('set status', { status: e.target.value as WorkplanStatus })}>
                {Object.entries(STATUS_WORDS).map(([value, word]) => <option key={value} value={value}>{word}</option>)}
              </select>
            </label>
            {task.status === 'blocked' && <Box id={at('blockedReason')} label={t('blockedBecause')} value={task.blockedReason ?? ''} onSave={(v) => set('set blocked reason', { blockedReason: v.trim() || null })} />}
            <Box id={at('duration')} type="number" label={task.durationGuess ? t('workingDaysAGuess') : t('workingDays')} value={task.duration === undefined ? '' : String(task.duration)} onSave={(v) => set('set duration', { duration: v.trim() === '' ? null : Number(v) })} />
            {day('actualStart', t('started'))}
            {day('actualFinish', t('finishedDate'))}
          </>
        )}
        {day('notBefore', t('notBefore'))}
        {day('due', t('due'))}
        {optional(task.owner, <Box id={at('owner')} label={t('owner')} value={task.owner ?? ''} onSave={(v) => set('set owner', { owner: v.trim() || null })} />)}
      </div>
      {!plan.projectStart && (task.notBefore || task.due) && <p className="write__muted">{t('datesCountOnlyOnceThe')}</p>}
      {optional(task.doneWhen, <Box id={at('doneWhen')} label={t('doneWhen')} lines={2} value={task.doneWhen} onSave={(doneWhen) => set('set done when', { doneWhen })} />)}
      {optional(task.notes, <Box id={at('notes')} label={t('notes')} lines={3} value={task.notes} onSave={(notes) => set('set notes', { notes })} />)}
      {hidden && <button type="button" className="write__link details__add" onClick={() => setAll(true)}>{t('addDateOwnerNote')}</button>}
      {onArticle && <p><button type="button" className="write__link details__add" onClick={() => onArticle(task)}>{task.refs?.some((r) => r.app === 'write') ? t('openArticle') : t('writeArticle')}</button></p>}
      {task.origin === 'model' && <p className="write__muted">{t('addedByAielia')}</p>}
      <Links plan={plan} view={view} task={task} edit={edit} way="before" />
      {above.map((l) => <p key={l.id} className="write__muted">{t('throughATaskAboveIt')}{' '}{nameOf(plan, view, l.from.id)}.</p>)}
      <Links plan={plan} view={view} task={task} edit={edit} way="after" />
    </section>
  )
}

/** The "Depends on" or "Blocks" list of one task, with its picker. */
/** One dependency's lag, note, confirmation and removal. `other` names it in the labels. */
export function LinkFields({ planId, link: l, other, edit, onRemove }: { planId: string; link: WorkplanLink; other: string; edit: Edit; /** Moves the keyboard somewhere that stays: the button pressed goes with the link. */ onRemove: () => void }): React.JSX.Element {
  return (
    <div className="link-fields">
      <span className="details__other">{other}</span>
      <Box type="number" shown={t('lagDays')} label={t('lagInWorkingDays', { other })} value={String(l.lag)} onSave={(v) => (v.trim() !== '' ? edit('set lag', [{ op: 'update_link', id: l.id, lag: Number(v) }]) : undefined)} id={`plan:${planId}:link:${l.id}:lag`} />
      <Box shown={t('why2')} label={t('why', { other })} value={l.reason ?? ''} onSave={(v) => edit('set link note', [{ op: 'update_link', id: l.id, reason: v.trim() || null }])} id={`plan:${planId}:link:${l.id}:reason`} />
      {l.origin === 'proposed' && <button type="button" className="write__link link-fields__confirm" onClick={() => void edit('confirm dependency', [{ op: 'add_link', from: l.from.id, to: l.to.id }])}>{t('proposedByAieliaConfirm')}</button>}
      <IconButton label={t('removeTheLinkWith', { other })} icon="close" className="link-fields__remove" onClick={() => { onRemove(); void edit('remove dependency', [{ op: 'remove_link', id: l.id }]) }} />
    </div>
  )
}

function Links({ plan, view, task, edit, way }: { plan: Workplan; view: WorkplanView; task: WorkplanTask; edit: Edit; way: 'before' | 'after' }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const opener = useRef<HTMLButtonElement>(null)
  const group = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const outside = (e: Event): void => { if (!group.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open])
  /** Closing the picker would otherwise drop the keyboard's place to the top of the page. */
  const close = (): void => {
    setOpen(false)
    opener.current?.focus()
  }
  const heading = way === 'before' ? t('dependsOnHeading') : t('blocks')
  const links = plan.links.filter((l) => (way === 'before' ? l.to.id : l.from.id) === task.id)
  const ends = (other: string): { from: string; to: string } => (way === 'before' ? { from: other, to: task.id } : { from: task.id, to: other })
  const wanted = query.trim().toLowerCase()
  const choices = open
    ? outlineRows(plan.tasks, new Set()).map((r) => r.item.id).filter((id) => id !== task.id && nameOf(plan, view, id).toLowerCase().includes(wanted))
    : []

  return (
    <div ref={group} className="details__links" role="group" aria-label={heading} onKeyDown={(e) => { if (e.key === 'Escape' && open) { e.preventDefault(); close() } }}>
      <h4>{heading}</h4>
      <ul>
        {links.map((l) => {
          const other = nameOf(plan, view, way === 'before' ? l.from.id : l.to.id)
          return (
            <li key={l.id}><LinkFields planId={plan.id} link={l} other={other} edit={edit} onRemove={() => opener.current?.focus()} /></li>
          )
        })}
      </ul>
      <button ref={opener} type="button" className="write__link" aria-expanded={open} aria-label={t('addTo2', { heading })} onClick={() => { setOpen(!open); setQuery('') }}>{t('add')}</button>
      {open && (
        <div className="details__picker">
          <input autoFocus type="search" aria-label={t('searchTasksFor', { heading })} placeholder={t('searchTasks')} value={query} onChange={(e) => setQuery(e.target.value)} />
          <ul>
            {choices.map((id) => {
              const { from, to } = ends(id)
              const why = refusal(plan, view, from, to)
              return (
                <li key={id}>
                  <button type="button" disabled={why !== undefined} onClick={() => { close(); void edit('add dependency', [{ op: 'add_link', from, to }]) }}>{nameOf(plan, view, id)}</button>
                  {why && <span className="write__muted"> {why}</span>}
                </li>
              )
            })}
          </ul>
          {choices.length === 0 && <p className="write__muted">{t('noTaskMatches')}</p>}
        </div>
      )}
    </div>
  )
}

const TODAY_GROUPS: { key: keyof PlanToday; title: string }[] = [
  { key: 'overdue', get title() { return t('overdueGroup') } },
  { key: 'inProgress', get title() { return t('inProgress') } },
  { key: 'canStart', get title() { return t('canStart') } },
  { key: 'thisWeek', get title() { return t('startingThisWeek') } },
]

/** What matters today, each task with its dates and a box to tick it off. */
export function TodayPanel({ plan, onShow, edit, today = localDay() }: { plan: Workplan; onShow: (id: string) => void; edit: Edit; today?: string }): React.JSX.Element {
  const view = workplanView(plan, today)
  const groups = planToday(plan, view, today)
  const dates = (id: string): string => {
    const s = view.schedule.ok ? view.schedule.tasks[id] : undefined
    if (!s?.start || !s.finish) return ''
    return s.start === s.finish ? shortDay(s.start) : `${shortDay(s.start)} – ${shortDay(s.finish)}`
  }
  const root = useRef<HTMLDivElement>(null)
  /** The ticked row goes: the keyboard moves to the box now in its place, or the one before. */
  const tick = (box: HTMLInputElement, id: string): void => {
    const boxes = (): Element[] => Array.from(root.current?.querySelectorAll('input[type="checkbox"]') ?? [])
    const at = boxes().indexOf(box)
    void edit('set status', [{ op: 'update_task', id, status: 'done' }]).then(() => keepFocus(() => boxes()[at], () => boxes()[at - 1], () => root.current))
  }
  if (TODAY_GROUPS.every((g) => groups[g.key].length === 0)) return <div ref={root} tabIndex={-1}><p className="write__muted">{t('nothingToDoToday')}</p></div>
  return (
    <div ref={root} tabIndex={-1}>
      {TODAY_GROUPS.filter((g) => groups[g.key].length > 0).map((g) => (
        <section key={g.key} aria-label={g.title}>
          <h3>{g.title}</h3>
          <ul className="write__rows">
            {groups[g.key].map((id) => (
              <li key={id} className="plan-row">
                <input type="checkbox" checked={false} aria-label={t('markDone', { name: nameOf(plan, view, id) })} title={t('markDone2')} onChange={(e) => tick(e.currentTarget, id)} />
                <span className="plan-row__name">
                  <button type="button" className="write__link plan-row__name" onClick={() => onShow(id)}>{nameOf(plan, view, id)}</button>
                  <span className="write__muted plan-today__when">{dates(id)}</span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}

function findingText(plan: Workplan, view: WorkplanView, f: WorkplanFinding): string {
  const task = f.taskId === undefined ? '' : nameOf(plan, view, f.taskId)
  const other = f.other === undefined ? '' : nameOf(plan, view, f.other)
  switch (f.check) {
    case 'overdue': return t('shouldHaveFinished', { task, days: days(f.days!) })
    case 'late': return t('isLate', { task, days: days(f.days!) })
    case 'deadline_missed': return t('afterDeadline', { days: days(f.days!) })
    case 'no_estimate': return t('hasNoEstimate', { task })
    case 'depends_on_dropped': return t('dependsOnDropped', { task, other })
    case 'done_before_predecessor': return t('doneBefore', { task, other })
    case 'blocked_without_reason': return t('blockedNoReason', { task })
    case 'empty_summary': return t('noSubtask', { task })
  }
}

/** What the code checks find. No model is called. */
export function IssuesPanel({ plan, onShow, today = localDay() }: { plan: Workplan; onShow: (id: string) => void; today?: string }): React.JSX.Element {
  const view = workplanView(plan, today)
  return view.findings.length === 0 ? <p className="write__muted">{t('noIssuesFound')}</p> : (
    <ul className="write__rows" aria-label={t('issues')}>
      {view.findings.map((f, i) => (
        <li key={i}>
          {f.taskId === undefined ? findingText(plan, view, f) : <button type="button" className="write__link plan-row__name" onClick={() => onShow(f.taskId!)}>{findingText(plan, view, f)}</button>}
        </li>
      ))}
    </ul>
  )
}

/** The plan's dates and working days. */
export function CalendarSettings({ plan, edit }: { plan: Workplan; edit: Edit }): React.JSX.Element {
  const { workingDays, holidays } = plan.calendar
  const root = useRef<HTMLElement>(null)
  const set = (label: string, fields: Omit<Extract<WorkplanOperation, { op: 'set_calendar' }>, 'op'>): Promise<boolean> => edit(label, [{ op: 'set_calendar', ...fields }])
  const removeHoliday = (day: string, at: number): void => {
    const left = (): Element[] => Array.from(root.current?.querySelectorAll('[aria-label^="Remove holiday"]') ?? [])
    void set('remove holiday', { holidays: holidays.filter((x) => x !== day) }).then(() => keepFocus(() => left()[at], () => left()[at - 1], () => root.current?.querySelector('[aria-label="Add a holiday"]')))
  }
  return (
    <section ref={root} className="calendar" aria-label={t('calendar')}>
      <h3>{t('calendar')}</h3>
      <Box id={`plan:${plan.id}:projectStart`} type="date" label={t('projectStart')} value={plan.projectStart ?? ''} onSave={(v) => set('set project start', { projectStart: v || null })} />
      <Box id={`plan:${plan.id}:deadline`} type="date" label={t('deadline')} value={plan.deadline ?? ''} onSave={(v) => set('set deadline', { deadline: v || null })} />
      <fieldset>
        <legend>{t('workingDays')}</legend>
        {FIRST_MONDAY.map((d) => (
          <label key={d}>
            {/* The last working day cannot be unticked: a week needs one. */}
            <input type="checkbox" checked={workingDays.includes(d)} disabled={workingDays.length === 1 && workingDays[0] === d} onChange={(e) => set('set working days', { workingDays: e.target.checked ? [...workingDays, d].sort() : workingDays.filter((w) => w !== d) })} />
            {weekdays()[d]}
          </label>
        ))}
      </fieldset>
      <ul aria-label={t('holidays')}>
        {holidays.map((h, i) => (
          <li key={h} className="plan-row">
            <span className="plan-row__name">{h}</span>
            <IconButton label={t('removeHoliday', { h })} icon="close" onClick={() => removeHoliday(h, i)} />
          </li>
        ))}
      </ul>
      <Box id={`plan:${plan.id}:holiday`} type="date" label={t('addAHoliday')} value="" onSave={(v) => (v && !holidays.includes(v) ? set('add holiday', { holidays: [...holidays, v].sort() }) : undefined)} />
    </section>
  )
}
