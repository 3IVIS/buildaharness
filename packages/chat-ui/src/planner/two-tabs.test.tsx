import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { InMemoryAdapter } from '@buildaharness/runtime'
import { planRefusalText, resolveConfig, type Workplan } from '@buildaharness/aielia'
import { createPlanServices } from './plan-services'
import { Outline } from './Outline'
import { PlanApp } from './PlanApp'
import { PLANS_CHANNEL } from './plan-tabs'

afterEach(() => { cleanup(); window.localStorage.clear() })

/** The plan as the second tab shows it, and the services of both tabs over one store. */
async function twoTabs() {
  const memory = new InMemoryAdapter()
  const tab = () => createPlanServices(resolveConfig({}).config, { memory, hostName: 'browser' })
  const [first, second] = [await tab(), await tab()]
  const { id } = await first.plans.create('Shared')
  await first.plans.apply(id, [{ op: 'add_task', id: 't1', title: 'One' }], { by: 'person', label: 'seed' })
  const addInFirst = () => first.plans.apply(id, [{ op: 'add_task', id: 't2', title: 'From the first tab' }], { by: 'person', label: 'add task' })
  return { first, second, id, addInFirst, stored: async (): Promise<Workplan> => (await first.plans.load(id))! }
}
/** What a tab hears when another one writes; jsdom has no second tab to do it. */
const fromElsewhere = async (): Promise<void> => {
  const other = new BroadcastChannel(PLANS_CHANNEL)
  other.postMessage('changed')
  await new Promise((r) => setTimeout(r, 50))
  other.close()
}

describe('the same plan in two tabs', () => {
  it('adds a task from a tab that has not seen the other’s, keeping both', async () => {
    const { second, id, addInFirst, stored } = await twoTabs()
    const stale = (await second.plans.load(id))!
    let shown = stale
    render(<Outline plan={stale} plans={second.plans} settings={second.settings} onPlan={(p) => { shown = p }} />)
    await addInFirst()
    await userEvent.click(screen.getByRole('button', { name: 'Add task' }))
    await waitFor(async () => expect((await stored()).tasks).toHaveLength(3))
    expect((await stored()).tasks.map((t) => t.title)).toEqual(['One', 'From the first tab', ''])
    expect(shown.tasks).toHaveLength(3)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('shows the other tab’s change when told of it, and says which value is newer under a field being typed in', async () => {
    const { first, second, id, addInFirst, stored } = await twoTabs()
    render(<PlanApp services={second} />)
    const title = await screen.findByRole('textbox', { name: 'Title of task 1' })
    await userEvent.type(title, ' typed here')
    await addInFirst()
    await first.plans.apply(id, [{ op: 'update_task', id: 't1', title: 'Renamed there' }], { by: 'person', label: 'rename task' })
    await act(fromElsewhere)
    expect(await screen.findByDisplayValue('From the first tab')).toBeTruthy()
    fireEvent.blur(title)
    await act(() => new Promise((r) => setTimeout(r, 30)))
    expect((await stored()).tasks[0]!.title).toBe('Renamed there')
    expect(screen.getAllByText(/This changed while you were typing/).length).toBeGreaterThan(0)
    expect(within(document.body).queryByRole('alert')).toBeNull()
  })

  it('names no task or link by its id when a change is refused', async () => {
    const { stored } = await twoTabs()
    const plan = await stored()
    const said = ['there is already a task t2', 'there is no task t9', 'there is no link lk4', 't1 already depends on t9 (link lk1)', 'task t1 cannot depend on itself']
      .map((reason) => planRefusalText(plan, [{ reason }]))
    for (const line of said) expect(line).not.toMatch(/\b(t\d+|lk\d+)\b/)
    expect(said[3]).toBe('"One" already depends on another task.')
  })
})
