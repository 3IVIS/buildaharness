import { useEffect, useRef, useState } from 'react'
import { planChain, workplanView, type PlanComparison, type PlanStoreService, type Workplan, type WorkplanOperation, type WorkplanTask } from '@buildaharness/aielia'
import { outlineRows, projectDays, timelineDrag, timelineLayout, TIMELINE_DAY_WIDTH, type SpendStore, type TimelineBar, type TimelineZoom } from '@buildaharness/runtime'
import { IconButton } from '../shared-ui/icons'
import { useLayout } from '../shared-ui/useLayout'
import type { Edit } from './Details'
import { localDay, shortDay } from './Outline'
import { useClosed } from './useClosed'
import { useUndoKeys } from './useUndoKeys'

const ZOOMS: TimelineZoom[] = ['day', 'week', 'month']
const ZOOM_WORDS: Record<TimelineZoom, string> = { day: 'Days', week: 'Weeks', month: 'Months' }

type Mode = 'move' | 'resize'
interface Drag { id: string; mode: Mode; from: number; dx: number }

export interface TimelineProps {
  plan: Workplan
  plans: PlanStoreService
  /** Where the closed branches are remembered, shared with the outline. */
  settings: SpendStore
  onPlan: (plan: Workplan) => void
  edit: Edit
  today?: string
  selected?: string
  onSelect?: (id: string) => void
  /** Only these rows show (the filter's matches and what is above them), with every branch open. */
  only?: ReadonlySet<string>
  /** A saved version being compared with: its bars show faintly under the present ones. */
  compare?: PlanComparison
}

const nameOf = (t: WorkplanTask): string => t.title.trim() || 'Untitled task'
const days = (n: number): string => `${n} working day${n === 1 ? '' : 's'}`

/** The plan as bars over working days, rows in the outline's order. Dragging sets "Not before" or the duration. No model is called. */
export function Timeline({ plan, plans, settings, onPlan, edit, today = localDay(), selected, onSelect, only, compare }: TimelineProps): React.JSX.Element {
  // On a phone each name sits above its bar, so the bars have the whole width; a finger gets taller rows.
  const phone = useLayout() === 'phone'
  const coarse = window.matchMedia?.('(pointer: coarse)').matches
  const ROW = phone ? 46 : coarse ? 40 : 30
  const BAR = phone ? 24 : (ROW - 16) / 2
  const [zoom, setZoom] = useState<TimelineZoom>('day')
  const [drag, setDrag] = useState<Drag | undefined>()
  const [said, setSaid] = useState('')
  const dragging = useRef<Drag | undefined>()

  const { closed, toggle } = useClosed(plan, settings, selected)

  const view = workplanView(plan, today)
  const rows = only ? outlineRows(plan.tasks, new Set()).filter((r) => only.has(r.item.id)) : outlineRows(plan.tasks, closed)
  const chain = planChain(view)
  // "Fit" squeezes or stretches the days so the whole plan is in sight.
  const [fit, setFit] = useState<number | undefined>()
  const scroller = useRef<HTMLDivElement>(null)
  const byId = new Map(plan.tasks.map((t) => [t.id, t]))
  const schedule = view.schedule.ok ? view.schedule : undefined
  const cal = plan.projectStart === undefined ? undefined : projectDays(plan.projectStart, plan.calendar)
  const asked = schedule && {
    rows: rows.map((r) => r.item.id),
    items: plan.tasks,
    tasks: schedule.tasks,
    links: plan.links.map((l) => ({ id: l.id, from: l.from.id, to: l.to.id, proposed: l.origin === 'proposed' })),
    zoom,
    rowHeight: ROW,
    calendar: plan.projectStart === undefined ? undefined : { projectStart: plan.projectStart, calendar: plan.calendar },
    today,
    deadline: plan.deadline,
    compare: compare?.tasks,
  }
  const atZoom = asked && timelineLayout(asked)
  const fitWidth = fit === undefined || !atZoom ? undefined : Math.min(40, Math.max(1, fit / (atZoom.lastDay - atZoom.firstDay + 1)))
  // The ticks follow how wide a day came out, not the zoom last pressed.
  const layout = fitWidth === undefined ? atZoom : timelineLayout({ ...asked!, dayWidth: fitWidth, zoom: fitWidth >= 18 ? 'day' : fitWidth >= 6 ? 'week' : 'month' })
  const shownZoom: TimelineZoom = fitWidth === undefined ? zoom : fitWidth >= 18 ? 'day' : fitWidth >= 6 ? 'week' : 'month'

  /** What a bar may be dragged to do; summaries and what already happened stay as they are. */
  function can(bar: TimelineBar): Record<Mode, boolean> {
    const t = byId.get(bar.id)!
    const open = !plan.tasks.some((o) => o.parentId === t.id) && t.status !== 'done' && !t.actualFinish
    // Without a project start a "Not before" date does not count, so there is nowhere to move to.
    return { move: open && !t.actualStart && cal !== undefined, resize: open && bar.kind !== 'milestone' }
  }

  function apply(id: string, mode: Mode, dx: number, dayWidth: number): void {
    const task = schedule?.tasks[id]
    const t = byId.get(id)
    const wanted = task && t && timelineDrag(task, mode, dx, dayWidth)
    if (!wanted) return
    setSaid('')
    if ('duration' in wanted) {
      void edit('change duration', [{ op: 'update_task', id, duration: wanted.duration }])
      return
    }
    const notBefore = cal!.dateOf(wanted.startDay)
    const after = workplanView({ ...plan, tasks: plan.tasks.map((o) => (o.id === id ? { ...o, notBefore } : o)) }, today).schedule
    const starts = after.ok ? after.tasks[id]?.startDay : undefined
    const op: WorkplanOperation = { op: 'update_task', id, notBefore }
    void edit('move task', [op]).then((done) => {
      if (done && starts !== undefined && starts > wanted.startDay) setSaid(`"${nameOf(t)}" cannot start that early: what it depends on holds it.`)
    })
  }
  const applyNow = useRef(apply)
  applyNow.current = apply

  const active = drag !== undefined
  const dayWidth = layout?.dayWidth ?? TIMELINE_DAY_WIDTH[zoom]
  useEffect(() => {
    if (!active) return
    const end = (): void => {
      dragging.current = undefined
      setDrag(undefined)
    }
    const move = (e: PointerEvent): void => {
      const now = dragging.current
      if (!now) return
      dragging.current = { ...now, dx: e.clientX - now.from }
      setDrag(dragging.current)
    }
    const up = (e: PointerEvent): void => {
      const now = dragging.current
      end()
      if (now) applyNow.current(now.id, now.mode, e.clientX - now.from, dayWidth)
    }
    const key = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') end()
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', end)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', end)
      window.removeEventListener('keydown', key)
    }
  }, [active, dayWidth])

  function start(e: React.PointerEvent, id: string, mode: Mode): void {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    // Preventing the default also stops the focus, which the arrow keys need.
    ;(e.currentTarget as HTMLElement).focus()
    onSelect?.(id)
    dragging.current = { id, mode, from: e.clientX, dx: 0 }
    setDrag(dragging.current)
  }

  function step(way: 'undo' | 'redo'): void {
    plans[way](plan.id).then((done) => {
      if (!done.ok) return setSaid(done.reason)
      setSaid(`${way === 'undo' ? 'Undid' : 'Redid'}: ${done.label}`)
      onPlan(done.plan)
    }).catch((e) => setSaid(e instanceof Error ? e.message : String(e)))
  }

  useUndoKeys(step)

  // Opens with today in sight, so a long plan does not start somewhere in its past.
  const todayX = layout ? layout.todayX : undefined
  const hasToday = todayX !== undefined
  const todayNow = useRef(todayX)
  todayNow.current = todayX
  useEffect(() => {
    const x = todayNow.current
    if (fit !== undefined) { if (scroller.current) scroller.current.scrollLeft = 0 }
    else if (scroller.current && hasToday && x !== undefined) scroller.current.scrollLeft = Math.max(0, x - scroller.current.clientWidth / 3)
  }, [zoom, hasToday, fit])

  // The months over the days, so a day number can be placed; only where the plan has dates.
  const months = (layout?.ticks ?? []).filter((t, i, all) => t.date !== undefined && t.date.slice(0, 7) !== all[i - 1]?.date?.slice(0, 7))
  const axis = months.length ? 40 : 24
  const monthName = (day: string): string => new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, { month: 'short', year: 'numeric', timeZone: 'UTC' })

  const nameRow = ({ item, hasChildren, closed: shut }: (typeof rows)[number]): React.ReactNode => (
    <>
      {hasChildren ? <button type="button" className="outline__twist" aria-expanded={!shut} aria-label={`${shut ? 'Open' : 'Close'} ${nameOf(item)}`} onClick={() => toggle(item.id)}>{shut ? '▸' : '▾'}</button> : <span className="outline__twist" />}
      <span className="outline__number">{view.numbers[item.id]}</span>
      <button type="button" className="timeline__title" onClick={() => onSelect?.(item.id)}>{nameOf(item)}</button>
    </>
  )

  function describe(bar: TimelineBar): string {
    const s = schedule!.tasks[bar.id]!
    const when = s.start && s.finish
      ? (s.start === s.finish ? shortDay(s.start) : `${shortDay(s.start)} to ${shortDay(s.finish)}`)
      : `day ${s.startDay} to ${s.finishDay}`
    return [
      `${view.numbers[bar.id]} ${nameOf(byId.get(bar.id)!)}: ${when}`,
      bar.kind === 'milestone' ? 'milestone' : days(s.duration),
      s.finished ? 'done' : s.critical ? 'critical' : `${days(s.slack)} of slack`,
      ...(s.overdueBy === undefined ? [] : [`overdue by ${days(s.overdueBy)}`]),
      ...(s.lateBy === undefined ? [] : [`late by ${days(s.lateBy)}`]),
      ...(s.noEstimate ? ['no estimate'] : []),
      ...(chain.has(bar.id) && !s.finished ? ['sets the end date'] : []),
      ...(compare?.tasks[bar.id]?.slipped ? [`${days(Math.abs(compare.tasks[bar.id]!.slipped))} ${compare.tasks[bar.id]!.slipped > 0 ? 'later' : 'earlier'} than in the compared version`] : []),
    ].join(', ')
  }

  return (
    <div className="timeline">
      <div className="timeline__bar">
        <div role="group" aria-label="Zoom">
          {ZOOMS.map((z) => <button key={z} type="button" className="plan-switch__one" aria-pressed={fit === undefined && zoom === z} onClick={() => { setFit(undefined); setZoom(z) }}>{ZOOM_WORDS[z]}</button>)}
          <button type="button" className="plan-switch__one" aria-pressed={fit !== undefined} title="Show the whole plan" onClick={() => setFit(scroller.current?.clientWidth || 600)}>Fit</button>
        </div>
        <IconButton label="Undo" icon="restore" onClick={() => step('undo')} />
        <IconButton label="Redo" icon="redo" onClick={() => step('redo')} />
      </div>
      <p className="write__muted timeline__help">
        {cal ? 'Drag a bar to set "Not before", or its end to set the duration.' : 'Set a project start in Settings to see dates and move bars. Drag the end of a bar to set the duration.'}
        {' '}On a bar, ← and → move it and Shift with them changes the duration.
      </p>
      <p className="write__muted outline__said" role="status">{said}</p>
      {!layout ? <p role="alert">The timeline cannot be worked out. Check the dates in Settings and on the tasks.</p> : !rows.length ? <p className="write__muted">{only ? 'No task matches.' : 'No tasks yet. Add them in the outline.'}</p> : (
        <div className="timeline__body">
          {!phone && (
            <ul className="timeline__names" aria-label="Tasks" style={{ paddingTop: axis }}>
              {rows.map((row) => (
                <li key={row.item.id} className={`timeline__name${selected === row.item.id ? ' timeline__name--selected' : ''}`} style={{ height: ROW, '--depth': row.depth } as React.CSSProperties}>{nameRow(row)}</li>
              ))}
            </ul>
          )}
          <div className="timeline__scroll" ref={scroller}>
            <div style={{ width: layout.width }}>
              <div className="timeline__axis" aria-hidden="true" style={{ height: axis }}>
                {months.map((t, i) => <span key={`m${t.day}`} className="timeline__month" style={{ left: t.x, width: (months[i + 1]?.x ?? layout.width) - t.x }}><b>{monthName(t.date!)}</b></span>)}
                {layout.ticks.map((t) => <span key={t.day} className="timeline__tick" style={{ left: t.x }}>{t.date === undefined ? t.day : shownZoom === 'day' ? Number(t.date.slice(8)) : shortDay(t.date)}</span>)}
              </div>
              <div className="timeline__chart" style={{ height: layout.height }}>
                <svg width={layout.width} height={layout.height} aria-hidden="true">
                  <defs><marker id="timeline-head" viewBox="0 0 6 6" refX="6" refY="3" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L6 3L0 6z" fill="currentColor" /></marker></defs>
                  {layout.ticks.map((t) => <line key={t.day} className="timeline__grid" x1={t.x} x2={t.x} y1={0} y2={layout.height} />)}
                  {layout.arrows.map((a) => <polyline key={a.link.id} transform={`translate(0 ${BAR + 8 - ROW / 2})`} className={`timeline__arrow${a.link.proposed ? ' timeline__arrow--proposed' : ''}`} points={a.points.map((p) => p.join(',')).join(' ')} markerEnd="url(#timeline-head)" />)}
                  {layout.todayX !== undefined && <line className="timeline__today" data-testid="today-line" x1={layout.todayX} x2={layout.todayX} y1={0} y2={layout.height} />}
                  {layout.deadlineX !== undefined && <line className="timeline__deadline" data-testid="deadline-line" x1={layout.deadlineX} x2={layout.deadlineX} y1={0} y2={layout.height} />}
                </svg>
                {phone && (
                  <ul className="timeline__over" aria-label="Tasks">
                    {rows.map((row, i) => (
                      <li key={row.item.id} style={{ top: i * ROW }}>
                        <span className={`timeline__name${selected === row.item.id ? ' timeline__name--selected' : ''}`} style={{ '--depth': row.depth } as React.CSSProperties}>{nameRow(row)}</span>
                      </li>
                    ))}
                  </ul>
                )}
                {layout.bars.map((bar) => {
                  const s = schedule!.tasks[bar.id]!
                  const may = can(bar)
                  const moved = drag?.id === bar.id ? drag.dx : 0
                  const milestone = bar.kind === 'milestone'
                  const left = bar.x + (drag?.mode === 'move' ? moved : 0) - (milestone ? 7 : 0)
                  const width = milestone ? 14 : Math.max(bar.width + (drag?.mode === 'resize' ? moved : 0), layout.dayWidth)
                  const marks = [bar.kind, chain.has(bar.id) && !s.finished && 'critical', s.lateBy !== undefined && 'late', s.overdueBy !== undefined && 'overdue', s.noEstimate && 'rough', s.finished && 'done', may.move && 'movable', selected === bar.id && 'selected']
                  return (
                    <div key={bar.id}>
                      {bar.was && <span className="timeline__was" data-testid={`was-${bar.id}`} style={{ left: bar.was.x - (milestone ? 4 : 0), width: milestone ? 8 : bar.was.width, top: bar.row * ROW + BAR + 15 }} />}
                      {compare?.tasks[bar.id]?.slipped ? <span className="timeline__slip" style={{ left: bar.x + Math.max(bar.width, 10) + 6, top: bar.row * ROW + BAR }}>{compare.tasks[bar.id]!.slipped > 0 ? '+' : '−'}{Math.abs(compare.tasks[bar.id]!.slipped)}d</span> : null}
                      {bar.slackWidth > 0 && <span className="timeline__slack" style={{ left: bar.x + bar.width, width: bar.slackWidth, top: bar.row * ROW + BAR + 8 }} />}
                      <button
                        type="button"
                        className={['timeline__item', ...marks.filter(Boolean).map((m) => `timeline__item--${m}`)].join(' ')}
                        style={{ left, width, top: bar.row * ROW + BAR }}
                        aria-label={describe(bar)}
                        title={describe(bar)}
                        onPointerDown={(e) => (may.move ? start(e, bar.id, 'move') : onSelect?.(bar.id))}
                        onClick={() => onSelect?.(bar.id)}
                        onKeyDown={(e) => {
                          const by = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0
                          const mode: Mode = e.shiftKey ? 'resize' : 'move'
                          if (!by) return
                          e.preventDefault()
                          if (may[mode]) apply(bar.id, mode, by * layout.dayWidth, layout.dayWidth)
                        }}
                      />
                      {may.resize && <span className="timeline__grip" data-testid={`grip-${bar.id}`} style={{ left: left + width - 4, top: bar.row * ROW + BAR }} onPointerDown={(e) => start(e, bar.id, 'resize')} />}
                    </div>
                  )
                })}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
