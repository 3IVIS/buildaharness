import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { useState } from 'react'
import { InMemoryAdapter } from '@buildaharness/runtime'
import { resolveConfig, type Workplan, type WorkplanOperation } from '@buildaharness/aielia'
import type { Edit } from './Details'
import { createPlanServices, type PlanServices } from './plan-services'
import { Timeline } from './Timeline'

afterEach(cleanup)

function Harness({ services, start }: { services: PlanServices; start: Workplan }): React.JSX.Element {
  const [plan, setPlan] = useState(start)
  const edit: Edit = async (label, ops) => {
    const done = await services.plans.apply(plan.id, ops, { by: 'person', label })
    if (done.ok) setPlan(done.plan)
    return done.ok
  }
  return <Timeline plan={plan} plans={services.plans} settings={services.settings} onPlan={setPlan} edit={edit} today="2027-03-02" />
}

async function setUp(more: WorkplanOperation[] = []) {
  const services = await createPlanServices(resolveConfig({}).config, { memory: new InMemoryAdapter(), hostName: 'browser' })
  const made = await services.plans.create('Dinner')
  const done = await services.plans.apply(made.id, [
    { op: 'set_calendar', projectStart: '2027-03-01', deadline: '2027-03-12' },
    { op: 'add_task', id: 't1', title: 'Soup' },
    { op: 'add_task', id: 't2', title: 'Stock', parentId: 't1', duration: 2 },
    { op: 'add_task', id: 't3', title: 'Bread', duration: 1 },
    { op: 'add_link', from: 't2', to: 't3' },
    ...more,
  ], { by: 'person', label: 'seed' })
  if (!done.ok) throw new Error('seed refused')
  render(<Harness services={services} start={(await services.plans.load(made.id))!} />)
  const task = async (id: string) => (await services.plans.load(made.id))!.tasks.find((t) => t.id === id)!
  return { services, task }
}

const bar = (number: string) => screen.getByRole('button', { name: new RegExp(`^${number} `) })
const pointer = (el: Element | Window, type: string, clientX: number) => fireEvent(el, new MouseEvent(type, { bubbles: true, cancelable: true, clientX, button: 0 }))
function drag(el: Element, dx: number) {
  pointer(el, 'pointerdown', 100)
  pointer(window, 'pointermove', 100 + dx)
  pointer(window, 'pointerup', 100 + dx)
}

describe('Timeline', () => {
  it('names the month and year over the days, and on a phone puts each name in the chart above its bar', async () => {
    await setUp()
    expect(document.querySelector('.timeline__month')?.textContent).toMatch(/Mar 2027/)
    expect(screen.getByRole('list', { name: 'Tasks' }).className).toBe('timeline__names')
    cleanup()
    const before = window.matchMedia
    window.matchMedia = ((query: string) => ({ matches: false, media: query })) as unknown as typeof window.matchMedia
    try {
      await setUp()
      expect(screen.getByRole('list', { name: 'Tasks' }).className).toBe('timeline__over')
    } finally {
      window.matchMedia = before
    }
  })

  it('shows a bar for each row, with the deadline and today', async () => {
    await setUp()
    expect(bar('1\\.1').getAttribute('aria-label')).toContain('2 working days')
    expect(bar('2').getAttribute('aria-label')).toContain('slack')
    expect(screen.getByTestId('today-line')).toBeTruthy()
    expect(screen.getByTestId('deadline-line')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Close Soup' }))
    expect(screen.queryByRole('button', { name: /^1\.1 / })).toBeNull()
  })

  it('sets "Not before" by dragging a bar and the duration by dragging its end, each undone in one step', async () => {
    const { task } = await setUp()
    drag(bar('2'), 2 * 28)
    await vi.waitFor(async () => expect((await task('t3')).notBefore).toBe('2027-03-05'))
    drag(screen.getByTestId('grip-t3'), 28)
    await vi.waitFor(async () => expect((await task('t3')).duration).toBe(2))
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await vi.waitFor(async () => expect((await task('t3')).duration).toBe(1))
  })

  it('never breaks a dependency, and says so', async () => {
    await setUp()
    drag(bar('2'), -2 * 28)
    expect(await screen.findByText(/cannot start that early/)).toBeTruthy()
    expect(bar('2').getAttribute('aria-label')).toMatch(/3 Mar|Mar 3/)
  })

  it('moves and resizes from the keyboard, and leaves summaries alone', async () => {
    const { task } = await setUp()
    expect(screen.queryByTestId('grip-t1')).toBeNull()
    fireEvent.keyDown(bar('2'), { key: 'ArrowRight' })
    await vi.waitFor(async () => expect((await task('t3')).notBefore).toBe('2027-03-04'))
    fireEvent.keyDown(bar('2'), { key: 'ArrowRight', shiftKey: true })
    await vi.waitFor(async () => expect((await task('t3')).duration).toBe(2))
  })

  it('has no dates or moving without a project start', async () => {
    const { task } = await setUp([{ op: 'set_calendar', projectStart: null }])
    expect(screen.queryByTestId('today-line')).toBeNull()
    drag(bar('2'), 2 * 28)
    drag(screen.getByTestId('grip-t3'), 28)
    await vi.waitFor(async () => expect((await task('t3')).duration).toBe(2))
    expect((await task('t3')).notBefore).toBeUndefined()
  })
})

describe('linking by dragging', () => {
  const at = (el: Element | Window, type: string, x: number, y: number) => fireEvent(el, new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 }))
  /** The middle of a bar, from where it is drawn (the chart's box is all zeros here). */
  const middle = (el: HTMLElement): [number, number] => [parseFloat(el.style.left) + parseFloat(el.style.width) / 2, parseFloat(el.style.top) + 8]

  it('draws a dependency from the end of one bar onto another, and says why when it cannot', async () => {
    const { services } = await setUp([{ op: 'add_task', id: 't4', title: 'Wine', duration: 1 }])
    const links = async () => (await services.plans.load((await services.plans.list())[0]!.id))!.links.map((l) => `${l.from.id}>${l.to.id}`)
    at(screen.getByTestId('link-t3'), 'pointerdown', 0, 0)
    at(window, 'pointermove', ...middle(bar('3')))
    at(window, 'pointerup', ...middle(bar('3')))
    await vi.waitFor(async () => expect(await links()).toEqual(['t2>t3', 't3>t4']))
    expect(await screen.findByText('Linked: "Wine" now waits for "Bread".')).toBeTruthy()

    at(screen.getByTestId('link-t4'), 'pointerdown', 0, 0)
    at(window, 'pointerup', ...middle(bar('1.1')))
    expect(screen.getByRole('status').textContent).toContain('would make a circle')
    expect(await links()).toEqual(['t2>t3', 't3>t4'])
  })

  it('marks the chart while a link is drawn, so the task panel can get out of the way', async () => {
    await setUp()
    const chart = document.querySelector('.timeline__chart')!
    at(screen.getByTestId('link-t3'), 'pointerdown', 0, 0)
    expect(chart.classList.contains('timeline__chart--linking')).toBe(true)
    at(window, 'pointerup', 5, 9999)
    expect(chart.classList.contains('timeline__chart--linking')).toBe(false)
  })

  it('lets go without a link on Escape or on an empty place', async () => {
    const { services } = await setUp()
    at(screen.getByTestId('link-t3'), 'pointerdown', 0, 0)
    fireEvent.keyDown(window, { key: 'Escape' })
    at(window, 'pointerup', ...middle(bar('1.1')))
    at(screen.getByTestId('link-t3'), 'pointerdown', 0, 0)
    at(window, 'pointerup', 5, 9999)
    expect((await services.plans.load((await services.plans.list())[0]!.id))!.links).toHaveLength(1)
  })
})
