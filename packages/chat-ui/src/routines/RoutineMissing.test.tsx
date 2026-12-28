import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createRoutine } from '@buildaharness/aielia'
import { InMemoryAdapter } from '@buildaharness/runtime'
import { afterEach, describe, expect, it } from 'vitest'
import { RoutinesApp } from './RoutinesApp'
import { createRoutinesServices } from './routines-services'

afterEach(() => { cleanup(); window.localStorage.clear() })

const search = (query: string) => ({ id: 's1', order: 0, title: 'Search', type: 'web_search' as const, query })

async function show(query: string, desktop: boolean, extra = {}) {
  const services = createRoutinesServices({ routines: new InMemoryAdapter(), runs: new InMemoryAdapter() }, { canSend: true, steps: {} })
  await services.store.update('a', () => ({ ...createRoutine({ id: 'a', name: 'Alpha' }), steps: [search(query)], ...extra }))
  render(<RoutinesApp desktop={desktop} services={services} />)
  await screen.findByRole('heading', { name: 'Alpha' })
}
const primary = () => document.querySelector('.routine-actions .plan-primary')?.textContent

describe('an incomplete routine', () => {
  it.each([false, true])('has completing the missing step as its main action (desktop: %s)', async (desktop) => {
    await show('', desktop)
    expect(primary()).toBe('Complete step 1')
    fireEvent.click(screen.getByRole('button', { name: 'Complete step 1' }))
    const form = await screen.findByRole('form', { name: 'Edit step 1' })
    await waitFor(() => expect(form.contains(document.activeElement)).toBe(true))
  })

  it('puts the keyboard in the field that is missing, not in the title', async () => {
    await show('', false)
    fireEvent.click(screen.getByRole('button', { name: 'Complete step 1' }))
    const form = await screen.findByRole('form', { name: 'Edit step 1' })
    await waitFor(() => expect(form.contains(document.activeElement)).toBe(true))
    expect((document.activeElement as HTMLInputElement).value).toBe('')
    expect(document.activeElement?.closest('label')?.textContent ?? '').not.toMatch(/^Title/)
  })

  it('opens the step from the Runs view too', async () => {
    await show('', false)
    fireEvent.click(screen.getByRole('button', { name: 'Runs' }))
    fireEvent.click(screen.getByRole('button', { name: 'Complete step 1' }))
    expect(await screen.findByRole('form', { name: 'Edit step 1' })).toBeTruthy()
  })

  it('opens the schedule when the schedule is what is wrong', async () => {
    await show('seeds', false, { schedule: { rule: { kind: 'hours', every: 0 }, missed: 'run_once' } })
    fireEvent.click(screen.getByRole('button', { name: 'Complete schedule and limits' }))
    await waitFor(() => expect(document.activeElement?.tagName).toBe('SELECT'))
  })

  it('keeps moving to the computer in the menu on the web', async () => {
    await show('', false)
    const menu = screen.getByLabelText('Actions for Alpha').parentElement as HTMLElement
    expect(within(menu).getByRole('button', { name: 'Move to my computer' })).toBeTruthy()
  })
})
