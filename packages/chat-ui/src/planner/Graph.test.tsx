import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react'
import { useState } from 'react'
import dagre from '@dagrejs/dagre'
import { graphBoxAt, graphLayout, InMemoryAdapter, type GraphBox } from '@buildaharness/runtime'
import { resolveConfig, type Workplan, type WorkplanOperation } from '@buildaharness/aielia'
import type { Edit } from './Details'
import { Graph } from './Graph'
import { createPlanServices, type PlanServices } from './plan-services'

afterEach(cleanup)

/** `n` tasks: a summary every ten with a nested one inside, a chain within each and links across summaries. */
function fixture(n: number) {
  const items: { id: string; parentId?: string; order: number }[] = []
  const links: { id: string; from: string; to: string }[] = []
  for (let i = 0; i < n; i++) {
    const group = i - (i % 10)
    const parentId = i % 10 === 0 ? undefined : i % 10 > 6 ? `t${group + 6}` : `t${group}`
    items.push({ id: `t${i}`, order: i, ...(parentId ? { parentId } : {}) })
    if (i % 10 >= 2 && i % 10 <= 5) links.push({ id: `a${i}`, from: `t${i - 1}`, to: `t${i}` })
    if (i % 10 === 8) links.push({ id: `b${i}`, from: `t${i - 1}`, to: `t${i}` }, { id: `c${i}`, from: `t${group + 1}`, to: `t${i}` })
    if (i >= 10 && i % 10 === 3) links.push({ id: `d${i}`, from: `t${i - 10}`, to: `t${i}` })
  }
  return { items, links }
}

function check(items: ReturnType<typeof fixture>['items'], boxes: GraphBox[]) {
  const parentOf = new Map(items.map((i) => [i.id, i.parentId]))
  const inside = (id: string, above: string): boolean => {
    for (let at = parentOf.get(id); at !== undefined; at = parentOf.get(at)) if (at === above) return true
    return false
  }
  const bad: string[] = []
  for (const a of boxes) {
    for (const b of boxes) {
      if (a.id >= b.id) continue
      const apart = a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y
      const [outer, inner] = inside(b.id, a.id) ? [a, b] : inside(a.id, b.id) ? [b, a] : [undefined, undefined]
      if (!outer) {
        if (!apart) bad.push(`${a.id} overlaps ${b.id}`)
      } else if (inner.x < outer.x || inner.y < outer.y || inner.x + inner.width > outer.x + outer.width || inner.y + inner.height > outer.y + outer.height) {
        bad.push(`${inner.id} leaves ${outer.id}`)
      }
    }
  }
  return bad
}

describe('graph layout', () => {
  it.each([10, 50, 200])('puts %i tasks without overlapping boxes, each inside its frame', (n) => {
    const { items, links } = fixture(n)
    const layout = graphLayout(dagre, { items, links })
    expect(layout.boxes).toHaveLength(n)
    expect(check(items, layout.boxes)).toEqual([])
    for (const b of layout.boxes) expect(b.x >= 0 && b.y >= 0 && b.x + b.width <= layout.width && b.y + b.height <= layout.height).toBe(true)
    // Earlier work is to the left.
    const box = new Map(layout.boxes.map((b) => [b.id, b]))
    expect(box.get('t1')!.x).toBeLessThan(box.get('t2')!.x)
  })

  it('draws a closed parent as one box that its links end on', () => {
    const { items, links } = fixture(20)
    const layout = graphLayout(dagre, { items, links, closed: new Set(['t0', 't10']) })
    expect(layout.boxes.map((b) => [b.id, b.kind])).toEqual([['t0', 'closed'], ['t10', 'closed']])
    expect(layout.arrows).toHaveLength(1)
    expect(layout.arrows[0]!.links.map((l) => l.id)).toEqual(['d13'])
    expect(check(items, layout.boxes)).toEqual([])
    expect(graphBoxAt(layout.boxes, layout.boxes[1]!.x + 1, layout.boxes[1]!.y + 1)?.id).toBe('t10')
    expect(graphBoxAt(layout.boxes, -5, -5)).toBeUndefined()
  })
})

function Harness({ services, start }: { services: PlanServices; start: Workplan }): React.JSX.Element {
  const [plan, setPlan] = useState(start)
  const edit: Edit = async (label, ops) => {
    const done = await services.plans.apply(plan.id, ops, { by: 'person', label })
    if (done.ok) setPlan(done.plan)
    return done.ok
  }
  return <Graph plan={plan} plans={services.plans} settings={services.settings} edit={edit} onPlan={setPlan} today="2027-03-02" />
}

async function setUp(more: WorkplanOperation[] = []) {
  const services = await createPlanServices(resolveConfig({}).config, { memory: new InMemoryAdapter(), hostName: 'browser' })
  const made = await services.plans.create('Dinner')
  const done = await services.plans.apply(made.id, [
    { op: 'set_calendar', projectStart: '2027-03-01' },
    { op: 'add_task', id: 't1', title: 'Soup' },
    { op: 'add_task', id: 't2', title: 'Stock', parentId: 't1', duration: 2 },
    { op: 'add_task', id: 't3', title: 'Bread', duration: 1 },
    ...more,
  ], { by: 'person', label: 'seed' })
  if (!done.ok) throw new Error('seed refused')
  render(<Harness services={services} start={(await services.plans.load(made.id))!} />)
  const links = async () => (await services.plans.load(made.id))!.links.map((l) => [l.from.id, l.to.id, l.lag])
  return { services, links }
}

const box = (number: string) => screen.getByRole('button', { name: new RegExp(`^${number.replace('.', '\\.')} (?!.* depends on )`) })
const pointer = (el: Element | Window, type: string, x: number, y: number) => fireEvent(el, new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 }))

/** jsdom lays nothing out, so the picture's own units are the pointer's. */
function dragOnto(from: string, to: string) {
  const target = box(to).parentElement!
  pointer(box(from), 'pointerdown', 0, 0)
  const x = parseFloat(target.style.left) + 5
  const y = parseFloat(target.style.top) + 5
  pointer(window, 'pointermove', x, y)
  pointer(window, 'pointerup', x, y)
}

describe('Graph', () => {
  it('opens shrunk to its pane when it is only a little too wide, so no box is cut off (PL-T15)', async () => {
    const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
      const canvas = this.querySelector<HTMLElement>('.graph__canvas')
      return this.classList.contains('graph__scroll') && canvas ? Math.round(parseFloat(canvas.style.width) * 0.9) : 0
    })
    await setUp()
    expect(screen.getByRole('button', { name: 'Actual size' }).textContent).toBe('90%')
    width.mockRestore()
  })

  it('draws slimmer boxes in a pane too narrow for the plan, so it is not cut at a size that can be read', async () => {
    // Narrower than the usual drawing at the smallest opening size, however wide that drawing is.
    let usual = 0
    const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
      const canvas = this.querySelector<HTMLElement>('.graph__canvas')
      if (!this.classList.contains('graph__scroll') || !canvas) return 0
      usual ||= parseFloat(canvas.style.width)
      return Math.floor(usual * 0.65)
    })
    await setUp([{ op: 'add_link', from: 't2', to: 't3' }])
    const canvas = document.querySelector<HTMLElement>('.graph__canvas')!
    const scale = Number(/scale\(([\d.]+)\)/.exec(canvas.style.transform)![1])
    expect(parseFloat(canvas.style.width)).toBeLessThan(usual)
    expect(parseFloat(canvas.style.width) * scale).toBeLessThanOrEqual(usual * 0.65 + 1)
    width.mockRestore()
  })

  it('links two tasks by dragging, edits the arrow and removes it', async () => {
    const { links } = await setUp()
    dragOnto('1.1', '2')
    const arrow = await screen.findByRole('button', { name: /^2 Bread depends on 1\.1 Stock, on the critical path$/ })
    expect(await links()).toEqual([['t2', 't3', 0]])
    fireEvent.keyDown(arrow, { key: 'Enter' })
    const lag = screen.getByRole('spinbutton', { name: /^Lag in working days/ })
    fireEvent.change(lag, { target: { value: '3' } })
    fireEvent.blur(lag)
    await screen.findByDisplayValue('3')
    expect(await links()).toEqual([['t2', 't3', 3]])
    fireEvent.click(screen.getByRole('button', { name: /^Remove the link/ }))
    await waitFor(async () => expect(await links()).toEqual([]))
    expect(screen.queryByRole('region', { name: 'Dependency' })).toBeNull()
  })

  it('says why a drop makes no dependency', async () => {
    const { links } = await setUp([{ op: 'add_link', from: 't2', to: 't3' }])
    dragOnto('2', '1.1')
    expect(screen.getByRole('status').textContent).toContain('would make a circle')
    dragOnto('1.1', '1')
    expect(screen.getByRole('status').textContent).toContain('above or below')
    expect(await links()).toEqual([['t2', 't3', 0]])
  })

  it('closes a summary to one box, remembered for the other views, and zooms', async () => {
    const { services } = await setUp()
    fireEvent.click(screen.getByRole('button', { name: 'Close Soup' }))
    expect(screen.queryByRole('button', { name: /^1\.1 / })).toBeNull()
    expect(screen.getByRole('button', { name: 'Open Soup' })).toBeTruthy()
    const plan = (await services.plans.list())[0]!
    expect(await services.settings.getSetting(`collapsed:${plan.id}`)).toEqual(['t1'])
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    expect(screen.getByRole('button', { name: 'Actual size' }).textContent).toBe('125%')
    fireEvent.wheel(screen.getByRole('region', { name: 'Dependency graph' }), { ctrlKey: true, deltaY: 1 })
    expect(screen.getByRole('button', { name: 'Actual size' }).textContent).toBe('114%')
  })
})
