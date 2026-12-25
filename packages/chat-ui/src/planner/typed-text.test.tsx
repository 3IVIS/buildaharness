import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { InMemoryAdapter } from '@buildaharness/runtime'
import { resolveConfig } from '@buildaharness/aielia'
import { PlanApp } from './PlanApp'
import { createPlanServices, type PlanServices } from './plan-services'

// A reload does not let a focused field be left: what was typed is stored when the plan is next opened.
afterEach(cleanup)
beforeEach(() => localStorage.clear())

const services = (memory: InMemoryAdapter): Promise<PlanServices> => createPlanServices(resolveConfig({}).config, { memory, hostName: 'browser' })
async function seed(): Promise<{ memory: InMemoryAdapter; s: PlanServices; id: string }> {
  const memory = new InMemoryAdapter()
  const s = await services(memory)
  const { id } = await s.plans.create('Office move')
  await s.plans.apply(id, [{ op: 'add_task', id: 't1', title: 'Pack' }], { by: 'person', label: 'seed' })
  await s.plans.addRecordEntry(id, 'decisions', 'Move in May')
  return { memory, s, id }
}
describe('plan text typed and not yet left', () => {
  it('the title typed and still focused is noted at once, and stored on the next visit', async () => {
    const { memory, s, id } = await seed()
    render(<PlanApp services={s} />)
    fireEvent.click(await screen.findByRole('button', { name: /Plan title/ }))
    fireEvent.change(screen.getByRole('textbox', { name: /Plan title/ }), { target: { value: 'Office move, May' } })
    // What is on the device when a reload comes, the box still focused.
    const note = localStorage.getItem(`aielia.draft:plan:${id}:title`)!
    expect(note).toContain('Office move, May')
    cleanup()
    await s.plans.apply(id, [{ op: 'update_plan', title: 'Office move' }], { by: 'person', label: 'as it was' })
    localStorage.setItem(`aielia.draft:plan:${id}:title`, note)
    render(<PlanApp services={await services(memory)} />)
    await waitFor(async () => expect((await s.plans.load(id))!.title).toBe('Office move, May'))
  })

  it('a decision is stored after a reload, but never over a newer one', async () => {
    const { memory, s, id } = await seed()
    const decision = (await s.plans.load(id))!.record.decisions[0]!.id
    const key = `aielia.draft:plan:${id}:decisions:${decision}`
    localStorage.setItem(key, JSON.stringify({ base: JSON.stringify('Move in May'), value: 'Move in June' }))
    render(<PlanApp services={s} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Decisions' }))
    await waitFor(async () => expect((await s.plans.load(id))!.record.decisions[0]!.text).toBe('Move in June'))
    cleanup()
    localStorage.setItem(key, JSON.stringify({ base: JSON.stringify('Move in May'), value: 'Move in July' }))
    render(<PlanApp services={await services(memory)} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Decisions' }))
    expect((await screen.findByText(/This changed while you were typing/)).textContent).toContain('Move in July')
    expect((await s.plans.load(id))!.record.decisions[0]!.text).toBe('Move in June')
    fireEvent.click(screen.getByRole('button', { name: 'Keep mine' }))
    await waitFor(async () => expect((await s.plans.load(id))!.record.decisions[0]!.text).toBe('Move in July'))
  })

  it('a task field survives the details being closed, and the chat message and project description stay', async () => {
    const { memory, s, id } = await seed()
    render(<PlanApp services={s} />)
    await screen.findByDisplayValue('Pack')
    fireEvent.focus(screen.getByLabelText('Title of task 1'))
    fireEvent.change(screen.getByLabelText('Title of task 1'), { target: { value: 'Pack boxes' } })
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'half a message' } })
    cleanup()
    await waitFor(async () => expect((await s.plans.load(id))!.tasks[0]!.title).toBe('Pack boxes'))
    render(<PlanApp services={await services(memory)} />)
    expect(await screen.findByLabelText('Message')).toHaveProperty('value', 'half a message')
  })
})
