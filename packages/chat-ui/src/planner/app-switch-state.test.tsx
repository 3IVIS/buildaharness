/** Another app takes the Plan screen away; the chosen task and view must be there again, and deleting all data must still forget them. */
import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react'
import { InMemoryAdapter } from '@buildaharness/runtime'
import { resolveConfig } from '@buildaharness/aielia'
import { readDraft } from '../shared-ui/drafts'
import { PlanApp } from './PlanApp'
import { createPlanServices } from './plan-services'

afterEach(cleanup)
beforeEach(() => localStorage.clear())

describe('Plan after switching apps', () => {
  it('keeps the view that was open', async () => {
    const memory = new InMemoryAdapter()
    const services = () => createPlanServices(resolveConfig({}).config, { memory, hostName: 'app' })
    const s = await services()
    const made = await s.plans.create('Alpha')
    await s.plans.apply(made.id, [{ op: 'add_task', id: 't1', title: 'Soup' }], { by: 'person', label: 'seed' })
    render(<PlanApp services={s} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Timeline' }))
    cleanup()
    render(<PlanApp services={await services()} />)
    expect(await screen.findByRole('button', { name: /^1 Soup: / })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Timeline' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('keeps the chosen task, and forgets it with "delete all"', async () => {
    const memory = new InMemoryAdapter()
    const s = await createPlanServices(resolveConfig({}).config, { memory, hostName: 'app' })
    const made = await s.plans.create('Alpha')
    await s.plans.apply(made.id, [{ op: 'add_task', id: 't1', title: 'Soup' }], { by: 'person', label: 'seed' })
    render(<PlanApp services={s} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Timeline' }))
    fireEvent.click(screen.getByRole('button', { name: /^1 Soup: / }))
    cleanup()
    expect(readDraft('plan:chosen')?.value).toEqual({ plan: made.id, id: 't1' })
    render(<PlanApp services={s} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Settings' }))
    fireEvent.click(screen.getByRole('button', { name: /^Delete all/ }))
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: /^Delete/ }))
    await screen.findByText('No plan yet')
    expect(readDraft('plan:chosen')).toBeUndefined()
    expect(readDraft('plan:view')).toBeUndefined()
  })
})
