import { t } from '../messages/plan'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import dagre from '@dagrejs/dagre'
import { planChain, workplanView, type PlanStoreService, type Workplan, type WorkplanLink, type WorkplanTask } from '@buildaharness/aielia'
import { graphBoxAt, graphLayout, type GraphArrow, type SpendStore } from '@buildaharness/runtime'
import { Hint } from '../shared-ui/Hint'
import { inBar } from './bar-slot'
import { LinkFields, refusal, type Edit } from './Details'
import { localDay } from '../shared-ui/dates'
import { useClosed } from './useClosed'
import { PAGE_WIDTH, usePrinting } from './usePrinting'
import { stepPlan, useUndoKeys } from './useUndoKeys'

const MIN_SCALE = 0.2
const MAX_SCALE = 2
/** A press that moves less than this is a click. */
const SLOP = 4

type Arrow = GraphArrow<{ id: string; from: string; to: string; link: WorkplanLink }>
interface Connect { from: string; x: number; y: number; moved: boolean }

export interface GraphProps {
  plan: Workplan
  plans: PlanStoreService
  /** Where the closed branches are remembered, shared with the outline. */
  settings: SpendStore
  edit: Edit
  onPlan: (plan: Workplan) => void
  today?: string
  selected?: string
  onSelect?: (id: string) => void
  /** Only looked at: boxes are chosen and closed, dependencies are not changed. */
  readOnly?: boolean
  /** Where the Plan screen's toolbar takes the zoom controls. */
  barSlot?: HTMLElement | null
}

const nameOf = (task: WorkplanTask | undefined): string => task?.title.trim() || t('untitledTask')
/** Taller than the shared default, so a task's name has two lines. */
const SIZES = { boxHeight: 48 }
/** A finger's targets are taller, so a group's name needs more room above its tasks. */
const TOUCH_SIZES = { ...SIZES, frameHeader: 46 }
/** For a pane too narrow for the plan: slimmer boxes, closer together, so that nothing is cut at a size that can still be read. */
const TIGHT = { boxWidth: 140, nodeGap: 10, padding: 8 }
/** The layout engine told which way earlier work lies; the shared layout asks for left to right. */
const downward = { layout: dagre.layout, graphlib: { Graph: class extends dagre.graphlib.Graph { setGraph(o: object): this { return super.setGraph({ ...o, rankdir: 'TB' }) as this } } } }
const OPENING_MIN_SCALE = 0.7
const clamp = (n: number): number => Math.min(MAX_SCALE, Math.max(MIN_SCALE, n))
const curve = ([x1, y1]: [number, number], [x2, y2]: [number, number], down: boolean): string => {
  if (down) {
    const dip = Math.max(24, Math.abs(y2 - y1) / 2)
    return `M${x1} ${y1}C${x1} ${y1 + dip} ${x2} ${y2 - dip} ${x2} ${y2}`
  }
  const bend = Math.max(24, Math.abs(x2 - x1) / 2)
  return `M${x1} ${y1}C${x1 + bend} ${y1} ${x2 - bend} ${y2} ${x2} ${y2}`
}

/** The plan as boxes and dependency arrows, summaries as frames. Drag one box onto another to link them; pick an arrow to edit it. No model is called. */
export function Graph({ plan, plans, onPlan, settings, edit, today = localDay(), selected, onSelect, readOnly, barSlot }: GraphProps): React.JSX.Element {
  const [zoom, setScale] = useState(1)
  // Earlier work is to the left, or above when that fits the pane better.
  const [isDown, setDown] = useState(false)
  const [tight, setTight] = useState(false)
  const [picked, setPicked] = useState<string | undefined>()
  const [connect, setConnect] = useState<Connect | undefined>()
  const [said, setSaid] = useState('')
  const { closed, toggle } = useClosed(plan, settings, selected)
  const scroller = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLDivElement>(null)
  const editor = useRef<HTMLElement>(null)
  // The editor is below the picture: it is brought into sight, or picking an arrow would seem to do nothing.
  useEffect(() => {
    editor.current?.scrollIntoView?.({ block: 'nearest' })
  }, [picked])
  const unpick = (): void => {
    scroller.current?.focus()
    setPicked(undefined)
  }

  useUndoKeys((way) => {
    stepPlan(plans, plan.id, way, setSaid, onPlan).catch((e) => setSaid(e instanceof Error ? e.message : String(e)))
  })

  const view = workplanView(plan, today)
  const byId = new Map(plan.tasks.map((t) => [t.id, t]))
  const tasks = view.schedule.ok ? view.schedule.tasks : {}
  const chain = planChain(view)
  const layOut = (top: boolean, narrow = tight) => {
    const found = graphLayout(top ? downward : dagre, {
      items: plan.tasks,
      links: plan.links.map((l) => ({ id: l.id, from: l.from.id, to: l.to.id, link: l })),
      closed,
      sizes: { ...(window.matchMedia?.('(pointer: coarse)').matches ? TOUCH_SIZES : SIZES), ...(narrow ? TIGHT : {}) },
    })
    if (!top) return found
    const boxes = new Map(found.boxes.map((b) => [b.id, b]))
    return { ...found, arrows: found.arrows.map((a) => {
      const from = boxes.get(a.from)!
      const to = boxes.get(a.to)!
      return { ...a, start: [from.x + from.width / 2, from.y + from.height] as [number, number], end: [to.x + to.width / 2, to.y] as [number, number] }
    }) }
  }
  // On paper nothing scrolls: the graph is drawn at the size that fits across the page, whichever way round is then larger.
  const printing = usePrinting()
  const onPage = (top: boolean): number => Math.min(1, PAGE_WIDTH / layOut(top).width)
  const down = printing && onPage(!isDown) > onPage(isDown) ? !isDown : isDown
  const scale = printing ? onPage(down) : zoom
  const layout = layOut(down)
  const name = (id: string): string => `${view.numbers[id]} ${nameOf(byId.get(id))}`
  const keyOf = (a: Arrow): string => `${a.from}>${a.to}`
  const chosen = layout.arrows.find((a) => keyOf(a) === picked)

  /** A dependency is on the critical path when both its ends are and nothing but it sets the later start. */
  const critical = (a: Arrow): boolean => a.links.some((l) => {
    const from = tasks[l.from]
    const to = tasks[l.to]
    return !!from && !!to && chain.has(l.from) && chain.has(l.to) && to.startDay <= from.finishDay + 1 + l.link.lag
  })

  function link(from: string, to: string): void {
    const why = refusal(plan, view, from, to)
    if (why !== undefined) {
      setSaid(t('cannotDependOn', { name: name(to), other: name(from), why }))
      return
    }
    setSaid('')
    void edit('add dependency', [{ op: 'add_link', from, to }])
  }

  /** Where a pointer is, in the picture's own units. */
  const at = (e: { clientX: number; clientY: number }): [number, number] => {
    const r = canvas.current!.getBoundingClientRect()
    return [(e.clientX - r.left) / scale, (e.clientY - r.top) / scale]
  }

  /** Follows the pointer until it is let go, wherever that happens. */
  function follow(e: React.PointerEvent, move: (e: PointerEvent) => void, done: (e: PointerEvent) => void): void {
    e.preventDefault()
    const stop = (): void => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', stop)
      setConnect(undefined)
    }
    const up = (ev: PointerEvent): void => {
      stop()
      done(ev)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', stop)
  }

  function startConnect(e: React.PointerEvent, from: string): void {
    if (readOnly || e.button !== 0) return
    e.stopPropagation()
    const [x0, y0] = [e.clientX, e.clientY]
    const far = (ev: PointerEvent): boolean => Math.hypot(ev.clientX - x0, ev.clientY - y0) >= SLOP
    follow(e, (ev) => {
      const [x, y] = at(ev)
      if (far(ev)) setConnect({ from, x, y, moved: true })
    }, (ev) => {
      if (!far(ev)) return
      const target = graphBoxAt(layout.boxes, ...at(ev))
      if (target && target.id !== from) link(from, target.id)
    })
  }

  function startPan(e: React.PointerEvent): void {
    const el = scroller.current!
    if (e.button !== 0 || (e.target as Element).closest('button, [role="button"]')) return
    const from = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop }
    follow(e, (ev) => {
      el.scrollLeft = from.left - (ev.clientX - from.x)
      el.scrollTop = from.top - (ev.clientY - from.y)
    }, () => {})
  }

  const some = plan.tasks.length > 0
  const fit = (floor = MIN_SCALE): void => {
    const el = scroller.current
    if (!el?.clientWidth) return
    const fits = (l: { width: number; height: number }): number => Math.min(1, el.clientWidth / l.width, el.clientHeight ? el.clientHeight / l.height : 1)
    const choose = (narrow: boolean): { top: boolean; scale: number; cut: boolean } => {
      const [across, stacked] = [fits(layOut(false, narrow)), fits(layOut(true, narrow))]
      // Left to right is the usual reading; top to bottom only where it is clearly the larger picture.
      const top = across < 1 && stacked > across * 1.15
      const scale = clamp(Math.max(floor, top ? stacked : across))
      return { top, scale, cut: layOut(top, narrow).width * scale > el.clientWidth + 1 }
    }
    let narrow = false
    let chosen = choose(narrow)
    if (chosen.cut) chosen = choose((narrow = true))
    setTight(narrow)
    setDown(chosen.top)
    setScale(chosen.scale)
  }

  // Opens fitted to its pane, but never so small that nothing can be read (a phone); Fit shows the whole plan. Once, when the graph
  // first has tasks: later zooming is the person's.
  useLayoutEffect(() => {
    fit(OPENING_MIN_SCALE)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [some])

  // Ctrl or Cmd with the wheel zooms; it has to be able to stop the page zooming, so it cannot be a passive listener.
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const wheel = (e: WheelEvent): void => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      setScale((s) => clamp(s * (e.deltaY < 0 ? 1.1 : 1 / 1.1)))
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [some])

  useEffect(() => {
    if (selected !== undefined) scroller.current?.querySelector(`[data-box="${CSS.escape(selected)}"]`)?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }, [selected, closed])

  if (!some) return <p className="write__muted">{t('addTasksInTheOutline')}</p>

  const source = connect && layout.boxes.find((b) => b.id === connect.from)

  return (
    <div className="graph" onKeyDown={(e) => {
      if (e.key !== 'Escape' || !chosen) return
      e.preventDefault()
      unpick()
    }}>
      {inBar(barSlot, (
        <div className="graph__bar">
          <div role="group" aria-label={t('zoom')}>
            <button type="button" className="plan-switch__one" aria-label={t('zoomOut')} disabled={scale <= MIN_SCALE} onClick={() => setScale(clamp(scale / 1.25))}>−</button>
            <button type="button" className="plan-switch__one" aria-label={t('actualSize')} onClick={() => setScale(1)}>{Math.round(scale * 100)}%</button>
            <button type="button" className="plan-switch__one" aria-label={t('zoomIn')} disabled={scale >= MAX_SCALE} onClick={() => setScale(clamp(scale * 1.25))}>+</button>
            <button type="button" className="plan-switch__one" onClick={() => fit()}>{t('fit')}</button>
          </div>
          {!readOnly && <Hint text={t('dragABoxOntoAnother')} />}
        </div>
      ))}
      {!view.schedule.ok && <p className="write__muted">{t('theDatesCannotBeWorked')}</p>}
      <p className="graph__said" role="status">{said}</p>
      <div ref={scroller} className="graph__scroll" tabIndex={0} role="region" aria-label={t('dependencyGraph')} onPointerDown={startPan}>
        <div style={{ width: layout.width * scale, height: layout.height * scale }}>
          <div ref={canvas} className="graph__canvas" style={{ width: layout.width, height: layout.height, transform: `scale(${scale})` }}>
            <svg width={layout.width} height={layout.height}>
              <defs>
                {['graph-head', 'graph-head-critical'].map((id) => <marker key={id} id={id} viewBox="0 0 6 6" refX="6" refY="3" markerWidth="7" markerHeight="7" markerUnits="userSpaceOnUse" orient="auto"><path className={id} d="M0 0L6 3L0 6z" /></marker>)}
              </defs>
              {layout.arrows.map((a) => {
                const marks = [critical(a) && 'critical', a.links.every((l) => l.link.origin === 'proposed') && 'proposed', keyOf(a) === picked && 'picked'].filter(Boolean)
                const d = curve(a.start, a.end, down)
                const pick = (): void => setPicked(keyOf(a))
                return (
                  <g
                    key={keyOf(a)}
                    className={['graph__arrow', ...marks.map((m) => `graph__arrow--${m}`)].join(' ')}
                    role="button"
                    tabIndex={0}
                    aria-pressed={keyOf(a) === picked}
                    aria-label={[t('edgeDepends', { task: name(a.to), other: name(a.from) }), ...(a.links.length > 1 ? [t('dependencyCount', { count: a.links.length })] : []), ...(critical(a) ? [t('onCritical')] : [])].join(', ')}
                    onClick={pick}
                    onKeyDown={(e) => {
                      if (e.key !== 'Enter' && e.key !== ' ') return
                      e.preventDefault()
                      pick()
                    }}
                  >
                    <path className="graph__hit" d={d} />
                    <path className="graph__line" d={d} markerEnd={critical(a) ? 'url(#graph-head-critical)' : 'url(#graph-head)'} />
                  </g>
                )
              })}
              {source && <line className="graph__rubber" data-testid="graph-rubber" x1={source.x + (down ? source.width / 2 : source.width)} y1={source.y + (down ? source.height : Math.min(source.height, 40) / 2)} x2={connect!.x} y2={connect!.y} />}
            </svg>
            {layout.boxes.map((box) => {
              const s = tasks[box.id]
              const marks = [box.kind, chain.has(box.id) && !s?.finished && 'critical', s?.lateBy !== undefined && 'late', s?.noEstimate && 'rough', s?.finished && 'done', selected === box.id && 'selected'].filter(Boolean)
              const words = [name(box.id), s?.duration === 0 ? t('milestone') : '', chain.has(box.id) && !s?.finished ? t('setsEndDate') : '', s?.lateBy !== undefined ? t('lateBy', { days: s.lateBy }) : '', s?.finished ? t('finished') : ''].filter(Boolean).join(', ')
              return (
                <div key={box.id} data-box={box.id} className={['graph__box', ...marks.map((m) => `graph__box--${m}`)].join(' ')} style={{ left: box.x, top: box.y, width: box.width, height: box.height }}>
                  {box.kind !== 'task' && (
                    <button type="button" className="graph__toggle" aria-label={box.kind === 'closed' ? t('openNamed', { name: nameOf(byId.get(box.id)) }) : t('closeNamed', { name: nameOf(byId.get(box.id)) })} aria-expanded={box.kind === 'frame'} onClick={() => toggle(box.id)}>{box.kind === 'closed' ? '▸' : '▾'}</button>
                  )}
                  <button type="button" className="graph__name" aria-label={words} title={words} onPointerDown={(e) => startConnect(e, box.id)} onClick={() => onSelect?.(box.id)}><span className="graph__label">{name(box.id)}</span></button>
                </div>
              )
            })}
          </div>
        </div>
      </div>
      {chosen && (
        <section ref={editor} className="graph__link" aria-label={t('dependency')}>
          <ul>
            {chosen.links.map((l) => <li key={l.id}>{readOnly ? `${name(l.from)} → ${name(l.to)}` : <LinkFields planId={plan.id} link={l.link} other={`${name(l.from)} → ${name(l.to)}`} edit={edit} onRemove={() => scroller.current?.focus()} />}</li>)}
          </ul>
          <button type="button" className="write__link" onClick={unpick}>{t('close')}</button>
        </section>
      )}
    </div>
  )
}
