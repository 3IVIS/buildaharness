import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, createEvent, within } from '@testing-library/react'
import { useState } from 'react'
import { InMemoryAdapter } from '@buildaharness/runtime'
import { resolveConfig, type Workplan, type WorkplanOperation } from '@buildaharness/aielia'
import { Outline } from './Outline'
import { createPlanServices, type PlanServices } from './plan-services'

afterEach(cleanup)

function Harness({ services, start }: { services: PlanServices; start: Workplan }): React.JSX.Element {
  const [plan, setPlan] = useState(start)
  return <Outline plan={plan} plans={services.plans} settings={services.settings} onPlan={setPlan} today="2026-03-02" />
}

async function setUp(ops: WorkplanOperation[] = []) {
  const services = await createPlanServices(resolveConfig({}).config, { memory: new InMemoryAdapter(), hostName: 'browser' })
  const made = await services.plans.create('Dinner')
  if (ops.length) await services.plans.apply(made.id, ops, { by: 'person', label: 'seed' })
  render(<Harness services={services} start={(await services.plans.load(made.id))!} />)
  /** The tree as "number title" lines, from what is stored. */
  const stored = async () => (await services.plans.load(made.id))!.tasks
  return { services, id: made.id, stored }
}

const soup: WorkplanOperation[] = [
  { op: 'add_task', id: 't1', title: 'Soup', duration: 9 },
  { op: 'add_task', id: 't2', title: 'Stock', parentId: 't1', duration: 2 },
  { op: 'add_task', id: 't3', title: 'Bread', duration: 1 },
  { op: 'add_link', from: 't2', to: 't3' },
]
const title = (n: string) => screen.getByLabelText(`Title of task ${n}`) as HTMLInputElement
const key = (el: Element, k: string, more: object = {}) => fireEvent.keyDown(el, { key: k, ...more })

describe('Outline', () => {
  it('builds three levels from the keyboard, saving what was typed', async () => {
    const { stored } = await setUp()
    fireEvent.click(screen.getByRole('button', { name: 'Add task' }))
    await vi.waitFor(() => expect(document.activeElement).toBe(title('1')))
    fireEvent.change(title('1'), { target: { value: 'Soup' } })
    key(title('1'), 'Enter')
    await vi.waitFor(() => expect(document.activeElement).toBe(title('2')))
    fireEvent.change(title('2'), { target: { value: 'Stock' } })
    key(title('2'), 'Tab')
    await vi.waitFor(() => expect(title('1.1').value).toBe('Stock'))
    key(title('1.1'), 'Enter')
    await vi.waitFor(() => expect(document.activeElement).toBe(title('1.2')))
    key(title('1.2'), 'Tab')
    await vi.waitFor(() => expect(title('1.1.1')).toBeTruthy())
    key(title('1.1.1'), 'Tab', { shiftKey: true })
    await vi.waitFor(() => expect(title('1.2')).toBeTruthy())
    expect((await stored()).map((t) => t.title)).toEqual(['Soup', 'Stock', ''])
  })

  it('moves, removes, and undoes and redoes with the keys', async () => {
    const { stored } = await setUp(soup)
    key(title('2'), 'ArrowUp', { altKey: true })
    await vi.waitFor(() => expect(title('1').value).toBe('Bread'))
    key(title('1'), 'z', { ctrlKey: true })
    await vi.waitFor(() => expect(title('1').value).toBe('Soup'))
    key(title('1'), 'z', { ctrlKey: true, shiftKey: true })
    await vi.waitFor(() => expect(title('1').value).toBe('Bread'))
    fireEvent.change(title('1'), { target: { value: '' } })
    key(title('1'), 'Backspace')
    await vi.waitFor(async () => expect(await stored()).toHaveLength(2))
    await vi.waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(2))
    fireEvent.click(screen.getByRole('button', { name: 'Delete with subtasks' }))
    await vi.waitFor(async () => expect(await stored()).toEqual([]))
  })

  it('leaves Tab to the browser after Escape or where there is no level to change', async () => {
    await setUp(soup)
    expect(key(title('1'), 'Tab')).toBe(true)
    key(title('2'), 'Escape')
    expect(key(title('2'), 'Tab')).toBe(true)
  })

  it('shows dependencies, dates and computed summaries, and remembers a closed branch', async () => {
    const { services, id } = await setUp([...soup, { op: 'set_calendar', projectStart: '2026-03-02' }, { op: 'update_task', id: 't3', due: '2026-03-03' }])
    expect(screen.getByText('after 1.1')).toBeTruthy()
    expect(screen.queryByLabelText(/^Status of 1 Soup/)).toBeNull()
    expect(screen.getByText(/\dd late/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Close 1 Soup' }))
    expect(screen.queryByDisplayValue('Stock')).toBeNull()
    await vi.waitFor(async () => expect(await services.settings.getSetting(`collapsed:${id}`)).toEqual(['t1']))
  })

  it('does not choose the task from a press on its chip or menus, which would move the row away', async () => {
    const services = await createPlanServices(resolveConfig({}).config, { memory: new InMemoryAdapter(), hostName: 'browser' })
    const made = await services.plans.create('Dinner')
    await services.plans.apply(made.id, soup, { by: 'person', label: 'seed' })
    const onSelect = vi.fn()
    render(<Outline plan={(await services.plans.load(made.id))!} plans={services.plans} settings={services.settings} onPlan={() => undefined} onSelect={onSelect} />)
    const chip = screen.getByText('after 1.1').closest('summary')!
    fireEvent.focus(chip)
    fireEvent.click(chip)
    fireEvent.click(screen.getByLabelText('Actions for 2 Bread'))
    expect(onSelect).not.toHaveBeenCalled()
    fireEvent.focus(title('2'))
    expect(onSelect).toHaveBeenCalledWith('t3')
  })

  it('sets status and duration', async () => {
    const { stored } = await setUp(soup)
    expect(screen.queryByRole('combobox')).toBeNull()
    fireEvent.click(within(screen.getByLabelText('Status of 2 Bread: To do').parentElement as HTMLElement).getByRole('button', { name: /Done/ }))
    const days = screen.getByLabelText('Working days for 2 Bread')
    fireEvent.change(days, { target: { value: '4' } })
    fireEvent.blur(days)
    await vi.waitFor(async () => expect((await stored()).find((t) => t.id === 't3')).toMatchObject({ status: 'done', duration: 4 }))
  })

  it('re-parents by dragging one row onto another', async () => {
    const { stored } = await setUp(soup)
    const rows = screen.getAllByRole('listitem')
    fireEvent.dragStart(rows[2]!.querySelector('[draggable]')!)
    const over = createEvent.drop(rows[0]!)
    fireEvent(rows[0]!, over)
    await vi.waitFor(async () => expect((await stored()).find((t) => t.id === 't3')?.parentId).toBe('t1'))
  })
})

describe('row menu', () => {
  it('closes on Escape, giving the focus back, and on a press elsewhere', async () => {
    await setUp(soup)
    const summary = screen.getByLabelText('Actions for 2 Bread')
    const menu = summary.parentElement as HTMLDetailsElement
    menu.open = true
    const item = within(menu).getByRole('button', { name: 'Indent' })
    item.focus()
    key(item, 'Escape')
    expect(menu.open).toBe(false)
    expect(document.activeElement).toBe(summary)
    menu.open = true
    fireEvent.pointerDown(document.body)
    expect(menu.open).toBe(false)
  })

  it('says so when working days are not a number, instead of dropping them in silence', async () => {
    const { stored } = await setUp(soup)
    const days = screen.getByLabelText('Working days for 2 Bread') as HTMLInputElement
    fireEvent.change(days, { target: { value: '1.5' } })
    fireEvent.blur(days)
    expect((await screen.findByRole('alert')).textContent).toBe('Working days is a whole number, like 3, so "1.5" was not saved.')
    expect(days.value).toBe('1')
    expect((await stored()).find((t) => t.id === 't3')!.duration).toBe(1)
  })
})
