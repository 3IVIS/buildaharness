import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react'
import { InMemoryAdapter } from '@buildaharness/runtime'
import { resolveConfig, type WorkplanOperation } from '@buildaharness/aielia'
import { PlanApp } from './PlanApp'
import { createPlanServices } from './plan-services'

afterEach(cleanup)
beforeEach(() => localStorage.clear())

async function open(ops: WorkplanOperation[]) {
  const s = await createPlanServices(resolveConfig({}).config, { memory: new InMemoryAdapter(), hostName: 'browser' })
  const { id } = await s.plans.create('Move')
  const done = await s.plans.apply(id, ops, { by: 'person', label: 'set up' })
  if (!done.ok) throw new Error(done.reasons[0]!.reason)
  render(<PlanApp services={s} />)
  await screen.findByRole('list', { name: 'Tasks' })
  return { load: async () => (await s.plans.load(id))! }
}

const tasks: WorkplanOperation[] = [
  { op: 'add_task', id: 't1', title: 'Find', duration: 2 },
  { op: 'add_task', id: 't2', title: 'Fit', duration: 3 },
]
const select = (n: number) => fireEvent.focus(screen.getByLabelText(`Title of task ${n}`))
const leave = (el: HTMLElement, value: string) => {
  fireEvent.change(el, { target: { value } })
  fireEvent.blur(el)
}

describe('task details', () => {
  it('edits fields, and puts a refused value back', async () => {
    const { load } = await open(tasks)
    select(1)
    const box = within(screen.getByRole('region', { name: 'Task 1' }))
    expect(box.queryByLabelText('Notes')).toBeNull()
    expect(box.queryByLabelText('Owner')).toBeNull()
    fireEvent.click(box.getByRole('button', { name: '+ add date / owner / note' }))
    leave(box.getByLabelText('Notes'), 'ring first')
    await vi.waitFor(async () => expect((await load()).tasks[0]!.notes).toBe('ring first'))
    leave(box.getByLabelText('Working days'), '-4')
    expect((await screen.findByRole('alert')).textContent).toBe('Working days must be a whole number from 0 to 36600.')
    expect((box.getByLabelText('Working days') as HTMLInputElement).value).toBe('2')
  })

  it('adds a dependency with lag and note, and explains a refused choice', async () => {
    const { load } = await open(tasks)
    select(2)
    fireEvent.click(screen.getByRole('button', { name: 'Add to Depends on' }))
    fireEvent.click(screen.getByRole('button', { name: '1 Find' }))
    await vi.waitFor(async () => expect((await load()).links).toHaveLength(1))
    leave(await screen.findByLabelText('Lag in working days, 1 Find'), '1')
    await vi.waitFor(async () => expect((await load()).links[0]!.lag).toBe(1))
    leave(screen.getByLabelText('Why, 1 Find'), 'keys')
    await vi.waitFor(async () => expect((await load()).links[0]!.reason).toBe('keys'))

    select(1)
    expect(within(screen.getByRole('group', { name: 'Blocks' })).getByText('2 Fit')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Add to Depends on' }))
    expect((screen.getByRole('button', { name: '2 Fit' }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText(/would make a circle: 1 Find → 2 Fit → 1 Find|would make a circle: 2 Fit → 1 Find → 2 Fit/)).toBeTruthy()
  })
})

describe('header, panels and calendar', () => {
  it('counts what is ready and late, lists issues and shows the task asked for', async () => {
    await open([...tasks, { op: 'add_task', id: 't3', title: 'Permit', due: '2020-01-01' }, { op: 'set_calendar', projectStart: '2020-01-06' }])
    expect(screen.getByText(/1 late · 3 ready/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Issues' }))
    fireEvent.click(screen.getByRole('button', { name: '3 Permit has no estimate.' }))
    expect(await screen.findByRole('region', { name: 'Task 3' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Today' }))
    expect(screen.getByRole('region', { name: 'Overdue' }).textContent).toContain('2 Fit')
    fireEvent.click(screen.getByRole('checkbox', { name: 'Mark 2 Fit done' }))
    await vi.waitFor(() => expect(screen.queryByRole('checkbox', { name: 'Mark 2 Fit done' })).toBeNull())
  })

  it('keeps the keyboard in place when a link is removed', async () => {
    const { load } = await open([...tasks, { op: 'add_link', from: 't1', to: 't2' }])
    select(2)
    const remove = screen.getByRole('button', { name: 'Remove the link with 1 Find' })
    remove.focus()
    fireEvent.click(remove)
    await vi.waitFor(async () => expect((await load()).links).toHaveLength(0))
    await vi.waitFor(() => expect(screen.queryByRole('button', { name: /Remove the link/ })).toBeNull())
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Add to Depends on' }))
  })

  it('changes the calendar', async () => {
    const { load } = await open(tasks)
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Sat' }))
    await vi.waitFor(async () => expect((await load()).calendar.workingDays).toEqual([1, 2, 3, 4, 5, 6]))
    leave(screen.getByLabelText('Project start'), '2027-03-01')
    await vi.waitFor(async () => expect((await load()).projectStart).toBe('2027-03-01'))
    leave(screen.getByLabelText('Add a holiday'), '2027-03-02')
    expect(await screen.findByRole('button', { name: 'Remove holiday 2027-03-02' })).toBeTruthy()
  })
})

describe('the dependency chip in the outline', () => {
  it('opens the link and edits it', async () => {
    const { load } = await open([...tasks, { op: 'add_link', from: 't1', to: 't2' }])
    fireEvent.click(screen.getByLabelText('What 2 Fit depends on'))
    const box = within(screen.getByLabelText('What 2 Fit depends on').parentElement!)
    leave(box.getByLabelText('Lag in working days, 1 Find'), '2')
    await vi.waitFor(async () => expect((await load()).links[0]!.lag).toBe(2))
    fireEvent.click(box.getByRole('button', { name: 'Remove the link with 1 Find' }))
    await vi.waitFor(async () => expect((await load()).links).toEqual([]))
  })
})
