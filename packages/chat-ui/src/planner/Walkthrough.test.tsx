import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { InMemoryAdapter } from '@buildaharness/runtime'
import { resolveConfig } from '@buildaharness/aielia'
import { PlanApp } from './PlanApp'
import { createPlanServices } from './plan-services'

afterEach(cleanup)
beforeEach(() => localStorage.clear())

const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement
const title = (n: string) => field(`Title of task ${n}`)
const leave = (el: HTMLElement, value: string) => {
  fireEvent.change(el, { target: { value } })
  fireEvent.blur(el)
}
const press = (el: Element, key: string, more: object = {}) => fireEvent.keyDown(el, { key, ...more })

describe('building a plan by hand, through the screen only', () => {
  it('makes three levels, links them, moves dates, undoes and reopens', async () => {
    const services = await createPlanServices(resolveConfig({}).config, { memory: new InMemoryAdapter(), hostName: 'browser' })
    const load = async () => (await services.plans.load((await services.plans.list())[0]!.id))!
    const task = async (name: string) => (await load()).tasks.find((t) => t.title === name)!
    const saved = (name: string) => vi.waitFor(async () => expect(await task(name)).toBeTruthy())
    const focused = (n: string) => vi.waitFor(() => expect(document.activeElement).toBe(title(n)))
    render(<PlanApp services={services} />)

    // Three levels: Kitchen > Units > Measure, Order; then Paint beside Kitchen.
    fireEvent.click(await screen.findByRole('button', { name: 'New plan' }))
    fireEvent.click(await screen.findByRole('button', { name: 'or add the first task' }))
    await focused('1')
    fireEvent.change(title('1'), { target: { value: 'Kitchen' } })
    press(title('1'), 'Enter')
    await focused('2')
    fireEvent.change(title('2'), { target: { value: 'Units' } })
    press(title('2'), 'Tab')
    await focused('1.1')
    press(title('1.1'), 'Enter')
    await focused('1.2')
    fireEvent.change(title('1.2'), { target: { value: 'Measure' } })
    press(title('1.2'), 'Tab')
    await focused('1.1.1')
    press(title('1.1.1'), 'Enter')
    await focused('1.1.2')
    fireEvent.change(title('1.1.2'), { target: { value: 'Order' } })
    press(title('1.1.2'), 'Enter')
    await focused('1.1.3')
    press(title('1.1.3'), 'Tab', { shiftKey: true })
    await focused('1.2')
    press(title('1.2'), 'Tab', { shiftKey: true })
    await focused('2')
    leave(title('2'), 'Paint')
    await saved('Paint')

    leave(field('Working days for 1.1.1 Measure'), '1')
    leave(field('Working days for 1.1.2 Order'), '5')
    leave(field('Working days for 2 Paint'), '2')
    await vi.waitFor(async () => expect((await task('Paint')).duration).toBe(2))

    // Order after Measure; Paint after the whole of Kitchen.
    const link = async (on: string, from: string, count: number) => {
      fireEvent.focus(title(on))
      fireEvent.click(await screen.findByRole('button', { name: 'Add to Depends on' }))
      fireEvent.click(screen.getByRole('button', { name: from }))
      await vi.waitFor(async () => expect((await load()).links).toHaveLength(count))
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Add to Depends on' }))
    }
    await link('1.1.2', '1.1.1 Measure', 1)
    await link('2', '1 Kitchen', 2)
    expect(await screen.findByText('day 7–8')).toBeTruthy()

    // A date set before the plan has a start says that it does not count yet.
    fireEvent.click(screen.getByRole('button', { name: '+ add date / owner / note' }))
    leave(field('Not before'), '2027-03-15')
    await vi.waitFor(async () => expect((await task('Paint')).notBefore).toBe('2027-03-15'))
    expect(screen.getByText(/count only once the plan has a project start/)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
    leave(field('Project start'), '2027-03-01')
    await vi.waitFor(async () => expect((await load()).projectStart).toBe('2027-03-01'))
    expect(screen.queryByText(/count only once/)).toBeNull()
    expect(screen.getByText(/ends 16 Mar|ends Mar 16/)).toBeTruthy()
    leave(field('Not before'), '2027-03-22')
    expect(await screen.findByText(/ends 23 Mar|ends Mar 23/)).toBeTruthy()

    // Undo takes back the date, then redo brings it again.
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await vi.waitFor(() => expect(field('Not before').value).toBe('2027-03-15'))
    fireEvent.click(screen.getByRole('button', { name: 'Redo' }))
    await vi.waitFor(() => expect(field('Not before').value).toBe('2027-03-22'))

    // Deleting a branch takes its links along, and one undo restores both.
    fireEvent.click(screen.getAllByRole('button', { name: 'Delete with subtasks' })[0]!)
    await vi.waitFor(async () => expect((await load()).tasks).toHaveLength(1))
    expect((await load()).links).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await vi.waitFor(async () => expect((await load()).tasks).toHaveLength(5))
    expect((await load()).links).toHaveLength(2)

    // What was built is what a fresh screen shows.
    cleanup()
    render(<PlanApp services={services} />)
    await screen.findByRole('list', { name: 'Tasks' })
    expect([title('1').value, title('1.1').value, title('1.1.2').value, title('2').value]).toEqual(['Kitchen', 'Units', 'Order', 'Paint'])
  }, 20_000)
})
