import { dateLocale } from '../shared-ui/language'
import { t as say } from '../messages/plan'
import { useEffect, useRef, useState } from 'react'
import { planChain, workplanView, type PlanComparison, type PlanStoreService, type Workplan, type WorkplanOperation, type WorkplanTask } from '@buildaharness/aielia'
import { outlineRows, projectDays, timelineDrag, timelineLayout, TIMELINE_DAY_WIDTH, type SpendStore, type TimelineBar, type TimelineZoom } from '@buildaharness/runtime'
import { UndoRedo } from '../shared-ui/UndoRedo'
import { useLayout } from '../shared-ui/useLayout'
import { refusal, type Edit } from './Details'
import { localDay } from '../shared-ui/dates'
import { shortDay } from './Outline'
import { Hint } from '../shared-ui/Hint'
import { inBar } from './bar-slot'
import { useClosed } from './useClosed'
import { PAGE_WIDTH, usePrinting } from './usePrinting'
import { stepPlan, useUndoKeys } from './useUndoKeys'

const ZOOMS: TimelineZoom[] = ['day', 'week', 'month']
const ZOOM_WORDS: Record<TimelineZoom, string> = {
  get day() { return say('days') },
  get week() { return say('weeks') },
  get month() { return say('months') },
}

type Mode = 'move' | 'resize'
interface Drag { id: string; mode: Mode; from: number; dx: number }
/** A dependency being drawn from the end of one bar; `x` and `y` are where the pointer is in the chart. */
interface Linking { from: string; x: number; y: number; over?: string }

/** What the names column takes of a printed page, leaving the rest to the bars. */
const PRINT_NAMES = 200
/** The room a date written on a squeezed axis needs. */
const TICK_ROOM = 66

/** How far beside a bar a dropped link still counts as on it. */
const LINK_REACH = 16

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
  /** Where the Plan screen's toolbar takes this view's controls. */
  barSlot?: HTMLElement | null
}

const nameOf = (t: WorkplanTask): string => t.title.trim() || say('untitledTask')
const days = (n: number): string => say('nWorkingDays', { count: n })

/** The plan as bars over working days, rows in the outline's order. Dragging sets "Not before" or the duration. No model is called. */
export function Timeline({ plan, plans, settings, onPlan, edit, today = localDay(), selected, onSelect, only, compare, barSlot }: TimelineProps): React.JSX.Element {
  // On paper it is a table of rows, names beside bars, whatever the screen's size.
  const printing = usePrinting()
  // On a phone each name sits above its bar, so the bars have the whole width; a finger gets taller rows.
  const phone = useLayout() === 'phone' && !printing
  const coarse = window.matchMedia?.('(pointer: coarse)').matches && !printing
  // For a finger on a phone the name above is a 40px target of its own, clear of the bar.
  const ROW = phone ? (coarse ? 62 : 46) : coarse ? 40 : 36
  const BAR = phone ? (coarse ? 40 : 24) : (ROW - 16) / 2
  const [zoom, setZoom] = useState<TimelineZoom>('day')
  const [drag, setDrag] = useState<Drag | undefined>()
  const [said, setSaid] = useState('')
  const dragging = useRef<Drag | undefined>()
  const [linking, setLinking] = useState<Linking | undefined>()
  const linkFrom = useRef<string | undefined>()
  const chart = useRef<HTMLDivElement>(null)

  const { closed, toggle } = useClosed(plan, settings, selected)

  const view = workplanView(plan, today)
  const rows = only ? outlineRows(plan.tasks, new Set()).filter((r) => only.has(r.item.id)) : outlineRows(plan.tasks, closed)
  const chain = planChain(view)
  // "Fit" squeezes or stretches the days so the whole plan is in sight.
  const [fit, setFit] = useState<number | undefined>()
  const scroller = useRef<HTMLDivElement>(null)
  // On paper nothing scrolls, so the whole plan is always fitted to the page.
  const room = printing ? PAGE_WIDTH - PRINT_NAMES : fit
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
  const fitWidth = room === undefined || !atZoom ? undefined : Math.min(40, Math.max(printing ? 0.05 : 1, room / (atZoom.lastDay - atZoom.firstDay + 1)))
  // The ticks follow how wide a day came out, not the zoom last pressed.
  const layout = fitWidth === undefined ? atZoom : timelineLayout({ ...asked!, dayWidth: fitWidth, zoom: fitWidth >= 18 ? 'day' : fitWidth >= 6 ? 'week' : 'month' })
  const shownZoom: TimelineZoom = fitWidth === undefined ? zoom : fitWidth >= 18 ? 'day' : fitWidth >= 6 ? 'week' : 'month'

  /** A place or width along the chart. On paper it is a share of the chart, which then takes whatever width the page has. */
  const along = (x: number, shift = 0): number | string => {
    if (!printing || !layout) return x + shift
    const share = `${(x / layout.width) * 100}%`
    return shift ? `calc(${share} + ${shift}px)` : share
  }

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
      if (done && starts !== undefined && starts > wanted.startDay) setSaid(say('cannotStartThatEarlyWhat', { name: nameOf(t) }))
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

  // Choosing a task can open its panel over the lower rows: the chosen bar, with the dot a link is drawn from, is brought back into sight.
  useEffect(() => {
    if (selected !== undefined) (chart.current?.querySelector('.timeline__link--on') ?? chart.current?.querySelector('.timeline__item--selected'))?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }, [selected])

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

  /** Where the pointer is in the chart, and the other task whose bar it is over. */
  function pointed(e: PointerEvent | React.PointerEvent, from: string): Linking {
    const box = chart.current!.getBoundingClientRect()
    const x = e.clientX - box.left
    const y = e.clientY - box.top
    const over = layout?.bars.find((b) => b.row === Math.floor(y / ROW) && b.id !== from && x >= b.x - LINK_REACH && x <= b.x + b.width + LINK_REACH)
    return { from, x, y, ...(over && { over: over.id }) }
  }
  function link(from: string, to: string): void {
    const why = refusal(plan, view, from, to)
    const names = say('bothNamed', { first: nameOf(byId.get(from)!), second: nameOf(byId.get(to)!) })
    if (why !== undefined) return setSaid(say('wereNotLinkedIt', { names, why }))
    setSaid('')
    void edit('add dependency', [{ op: 'add_link', from, to }]).then((done) => { if (done) setSaid(say('linkedNowWaitsFor', { name: nameOf(byId.get(to)!), other: nameOf(byId.get(from)!) })) })
  }
  const linkNow = useRef({ pointed, link })
  linkNow.current = { pointed, link }
  const drawing = linking !== undefined
  useEffect(() => {
    if (!drawing) return
    const end = (): void => {
      linkFrom.current = undefined
      setLinking(undefined)
    }
    const move = (e: PointerEvent): void => {
      if (linkFrom.current !== undefined) setLinking(linkNow.current.pointed(e, linkFrom.current))
    }
    const up = (e: PointerEvent): void => {
      const from = linkFrom.current
      const over = from === undefined ? undefined : linkNow.current.pointed(e, from).over
      end()
      if (from !== undefined && over !== undefined) linkNow.current.link(from, over)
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
  }, [drawing])

  function startLink(e: React.PointerEvent, id: string): void {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    // A finger's pointer is held by what it started on; let go, so the release is read where it happens.
    ;(e.target as Element).releasePointerCapture?.(e.pointerId)
    onSelect?.(id)
    linkFrom.current = id
    setLinking(pointed(e, id))
  }

  function step(way: 'undo' | 'redo'): void {
    stepPlan(plans, plan.id, way, setSaid, onPlan).catch((e) => setSaid(e instanceof Error ? e.message : String(e)))
  }

  useUndoKeys(step)

  // Fit stays fitted while the pane changes width, as when a task's panel opens beside it.
  const fitting = fit !== undefined
  const hasChart = rows.length > 0 && layout !== undefined
  useEffect(() => {
    const el = scroller.current
    if (!fitting || !el || typeof ResizeObserver === 'undefined') return
    const watch = new ResizeObserver(() => { if (el.clientWidth) setFit(el.clientWidth) })
    watch.observe(el)
    return () => watch.disconnect()
  }, [fitting, hasChart])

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
  // Fitted or printed, weeks can come out narrower than their dates: only the dates that have room for their words are written.
  let written = -Infinity
  const labelled = (layout?.ticks ?? []).filter((t) => {
    if (room === undefined || shownZoom === 'day') return true
    if (t.x - written < TICK_ROOM || t.x + TICK_ROOM > layout!.width) return false
    written = t.x
    return true
  })
  const monthName = (day: string): string => new Date(`${day}T00:00:00Z`).toLocaleDateString(dateLocale(), { month: 'short', year: 'numeric', timeZone: 'UTC' })

  const nameRow = ({ item, hasChildren, closed: shut }: (typeof rows)[number]): React.ReactNode => (
    <>
      {hasChildren ? <button type="button" className="outline__twist" aria-expanded={!shut} aria-label={shut ? say('openNamed', { name: nameOf(item) }) : say('closeNamed', { name: nameOf(item) })} onClick={() => toggle(item.id)}>{shut ? '▸' : '▾'}</button> : <span className="outline__twist" />}
      <span className="outline__number">{view.numbers[item.id]}</span>
      <button type="button" className="timeline__title" data-task={item.id} title={nameOf(item)} onClick={() => onSelect?.(item.id)}>{nameOf(item)}</button>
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
      s.finished ? say('finished') : s.critical ? say('critical') : say('slack', { days: days(s.slack) }),
      ...(s.overdueBy === undefined ? [] : [say('overdueBy', { days: days(s.overdueBy) })]),
      ...(s.lateBy === undefined ? [] : [say('lateBy', { days: days(s.lateBy) })]),
      ...(s.noEstimate ? [say('noEstimate')] : []),
      ...(chain.has(bar.id) && !s.finished ? [say('setsEndDate')] : []),
      ...(compare?.tasks[bar.id]?.slipped ? [compare.tasks[bar.id]!.slipped > 0 ? say('laterThanCompared', { days: days(compare.tasks[bar.id]!.slipped) }) : say('earlierThanCompared', { days: days(-compare.tasks[bar.id]!.slipped) })] : []),
    ].join(', ')
  }

  /** A task's bar and what goes with it. `base` is how far down the chart the box they are drawn in starts. */
  function barParts(bar: TimelineBar, base: number): React.ReactNode {
    const top = bar.row * ROW - base
    const s = schedule!.tasks[bar.id]!
    const may = can(bar)
    const moved = drag?.id === bar.id ? drag.dx : 0
    const milestone = bar.kind === 'milestone'
    const left = bar.x + (drag?.mode === 'move' ? moved : 0) - (milestone ? 7 : 0)
    const width = milestone ? 14 : Math.max(bar.width + (drag?.mode === 'resize' ? moved : 0), layout!.dayWidth)
    const marks = [bar.kind, chain.has(bar.id) && !s.finished && 'critical', s.lateBy !== undefined && 'late', s.overdueBy !== undefined && 'overdue', s.noEstimate && 'rough', s.finished && 'done', may.move && 'movable', selected === bar.id && 'selected', linking?.over === bar.id && 'target']
    // The dot sits past the bar and its resize grip.
    const after = left + width + 5
    return (
      <div key={bar.id} className="timeline__row">
        {bar.was && <span className="timeline__was" data-testid={`was-${bar.id}`} style={{ left: along(bar.was.x, milestone ? -4 : 0), width: milestone ? 8 : along(bar.was.width), top: top + BAR + 15 }} />}
        {compare?.tasks[bar.id]?.slipped ? <span className="timeline__slip" style={{ left: along(bar.x + Math.max(bar.width, 10), 6), top: top + BAR }}>{compare.tasks[bar.id]!.slipped > 0 ? '+' : '−'}{Math.abs(compare.tasks[bar.id]!.slipped)}d</span> : null}
        {bar.slackWidth > 0 && <span className="timeline__slack" style={{ left: along(bar.x + bar.width), width: along(bar.slackWidth), top: top + BAR + 8 }} />}
        <button
          type="button"
          className={['timeline__item', ...marks.filter(Boolean).map((m) => `timeline__item--${m}`)].join(' ')}
          style={{ left: milestone ? along(left + 7, -7) : along(left), width: milestone ? width : along(width), top: top + BAR }}
          aria-label={describe(bar)}
          title={describe(bar)}
          onPointerDown={(e) => (may.move ? start(e, bar.id, 'move') : onSelect?.(bar.id))}
          onClick={() => onSelect?.(bar.id)}
          onKeyDown={(e) => {
            const by = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0
            const mode: Mode = e.shiftKey ? 'resize' : 'move'
            if (!by) return
            e.preventDefault()
            if (may[mode]) apply(bar.id, mode, by * layout!.dayWidth, layout!.dayWidth)
          }}
        />
        {may.resize && <span className="timeline__grip" data-testid={`grip-${bar.id}`} style={{ left: left + width - 4, top: top + BAR }} onPointerDown={(e) => start(e, bar.id, 'resize')} />}
        {layout!.bars.length > 1 && <span className={`timeline__link${selected === bar.id ? ' timeline__link--on' : ''}`} data-testid={`link-${bar.id}`} title={say('dragOntoAnotherBarTo')} style={{ left: after, top: top + BAR + (milestone ? 2 : 3) }} onPointerDown={(e) => startLink(e, bar.id)} />}
      </div>
    )
  }

  const axisRow = (): React.ReactNode => (
    <div className="timeline__axis" aria-hidden="true" style={{ height: axis }}>
      {months.map((t, i) => <span key={`m${t.day}`} className="timeline__month" style={{ left: along(t.x), width: along((months[i + 1]?.x ?? layout!.width) - t.x) }}><b>{monthName(t.date!)}</b></span>)}
      {labelled.map((t) => <span key={t.day} className="timeline__tick" style={{ left: along(t.x) }}>{t.date === undefined ? t.day : shownZoom === 'day' ? Number(t.date.slice(8)) : shortDay(t.date)}</span>)}
    </div>
  )

  const arrowHead = <defs><marker id="timeline-head" viewBox="0 0 6 6" refX="6" refY="3" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L6 3L0 6z" fill="currentColor" /></marker></defs>

  /**
   * On paper each task is a row of a table: its name beside its own slice of the chart, so a page break moves both together, and the dates
   * are at the head of every page. Names beside one tall chart would part from their bars at the first break.
   */
  function paper(): React.ReactNode {
    const lift = BAR + 8 - ROW / 2
    return (
      <table className="timeline__paper">
        <colgroup><col style={{ width: PRINT_NAMES }} /><col /></colgroup>
        <thead><tr><th /><th><div className="timeline__sheet" style={{ width: layout!.width }}>{axisRow()}</div></th></tr></thead>
        <tbody>
          {rows.map((row, i) => {
            const from = i * ROW
            const arrows = layout!.arrows.filter((a) => Math.min(...a.points.map((p) => p[1])) + lift < from + ROW && Math.max(...a.points.map((p) => p[1])) + lift > from - 4)
            return (
              <tr key={row.item.id}>
                <td><div className={`timeline__name${selected === row.item.id ? ' timeline__name--selected' : ''}`} style={{ height: ROW, '--depth': row.depth } as React.CSSProperties}>{nameRow(row)}</div></td>
                <td>
                  <div className="timeline__chart" style={{ height: ROW }}>
                    <svg width={layout!.width} height={ROW} viewBox={`0 ${from} ${layout!.width} ${ROW}`} preserveAspectRatio="none" aria-hidden="true">
                      {i === 0 && arrowHead}
                      {layout!.ticks.map((t) => <line key={t.day} className="timeline__grid" x1={t.x} x2={t.x} y1={from} y2={from + ROW} />)}
                      {arrows.map((a) => <polyline key={a.link.id} transform={`translate(0 ${lift})`} className={`timeline__arrow${a.link.proposed ? ' timeline__arrow--proposed' : ''}`} points={a.points.map((p) => p.join(',')).join(' ')} markerEnd="url(#timeline-head)" />)}
                      {layout!.todayX !== undefined && <line className="timeline__today" x1={layout!.todayX} x2={layout!.todayX} y1={from} y2={from + ROW} />}
                      {layout!.deadlineX !== undefined && <line className="timeline__deadline" x1={layout!.deadlineX} x2={layout!.deadlineX} y1={from} y2={from + ROW} />}
                    </svg>
                    {layout!.bars.filter((b) => b.row === i).map((b) => barParts(b, from))}
                  </div>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    )
  }

  return (
    <div className="timeline">
      {inBar(barSlot, (
        <div className="timeline__bar">
          <div role="group" aria-label={say('zoom')}>
            {ZOOMS.map((z) => <button key={z} type="button" className="plan-switch__one" aria-pressed={fit === undefined && zoom === z} onClick={() => { setFit(undefined); setZoom(z) }}>{ZOOM_WORDS[z]}</button>)}
            <button type="button" className="plan-switch__one" aria-pressed={fit !== undefined} title={say('showTheWholePlan')} onClick={() => setFit(scroller.current?.clientWidth || 600)}>{say('fit')}</button>
          </div>
          <UndoRedo onUndo={() => step('undo')} onRedo={() => step('redo')} />
          <Hint text={`${cal ? say('dragWithDates') : say('dragWithoutDates')} ${say('dragDot')}`} />
        </div>
      ))}
      <p className="write__muted outline__said" role="status">{said}</p>
      {!layout ? <p role="alert">{say('theTimelineCannotBeWorked')}</p> : !rows.length ? <p className="write__muted">{only ? say('noTaskMatches') : say('noTasksYetAddThem')}</p> : printing ? paper() : (
        <div className="timeline__body">
          {!phone && (
            <ul className="timeline__names" aria-label={say('tasks')} style={{ paddingTop: axis }}>
              {rows.map((row) => (
                <li key={row.item.id} className={`timeline__name${selected === row.item.id ? ' timeline__name--selected' : ''}`} style={{ height: ROW, '--depth': row.depth } as React.CSSProperties}>{nameRow(row)}</li>
              ))}
            </ul>
          )}
          <div className="timeline__scroll" ref={scroller}>
            <div className="timeline__sheet" style={{ width: layout.width }}>
              {axisRow()}
              <div className={`timeline__chart${linking ? ' timeline__chart--linking' : ''}`} ref={chart} style={{ height: layout.height }}>
                <svg width={layout.width} height={layout.height} viewBox={`0 0 ${layout.width} ${layout.height}`} preserveAspectRatio="none" aria-hidden="true">
                  {arrowHead}
                  {layout.ticks.map((t) => <line key={t.day} className="timeline__grid" x1={t.x} x2={t.x} y1={0} y2={layout.height} />)}
                  {layout.arrows.map((a) => <polyline key={a.link.id} transform={`translate(0 ${BAR + 8 - ROW / 2})`} className={`timeline__arrow${a.link.proposed ? ' timeline__arrow--proposed' : ''}`} points={a.points.map((p) => p.join(',')).join(' ')} markerEnd="url(#timeline-head)" />)}
                  {layout.todayX !== undefined && <line className="timeline__today" data-testid="today-line" x1={layout.todayX} x2={layout.todayX} y1={0} y2={layout.height} />}
                  {layout.deadlineX !== undefined && <line className="timeline__deadline" data-testid="deadline-line" x1={layout.deadlineX} x2={layout.deadlineX} y1={0} y2={layout.height} />}
                  {linking && layout.bars.filter((b) => b.id === linking.from).map((b) => <line key={b.id} className="timeline__linking" x1={b.x + b.width} y1={b.row * ROW + BAR + 8} x2={linking.x} y2={linking.y} markerEnd="url(#timeline-head)" />)}
                </svg>
                {phone && (
                  <ul className="timeline__over" aria-label={say('tasks')}>
                    {rows.map((row, i) => (
                      <li key={row.item.id} style={{ top: i * ROW }}>
                        <span className={`timeline__name${selected === row.item.id ? ' timeline__name--selected' : ''}`} style={{ '--depth': row.depth } as React.CSSProperties}>{nameRow(row)}</span>
                      </li>
                    ))}
                  </ul>
                )}
                {layout.bars.map((bar) => barParts(bar, 0))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
