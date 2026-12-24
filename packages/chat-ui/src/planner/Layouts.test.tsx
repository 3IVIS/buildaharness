import { describe, it, expect, vi, afterEach } from 'vitest'
import 'fake-indexeddb/auto'
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react'
import { InMemoryAdapter } from '@buildaharness/runtime'
import type { AssistantConfig } from '@buildaharness/aielia'
import { PlanApp } from './PlanApp'
import { createPlanServices } from './plan-services'
import PlanHost from './PlanHost'

vi.mock('./desktop-platform', () => ({
  desktopPlanPlatform: async () => ({ memory: new (await import('@buildaharness/runtime')).InMemoryAdapter({ scope: 'thread', namespace: `plan-host-${Math.random()}` }), hostName: 'app' }),
}))

const config = { llmBackend: 'proxy', model: 'm' } as AssistantConfig

/** A window of the given width, as far as media queries go. */
function setWidth(px: number): void {
  window.matchMedia = ((q: string) => ({ matches: px >= Number(/min-width: (\d+)/.exec(q)?.[1] ?? Infinity), addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia
}

afterEach(() => {
  cleanup()
  delete (window as { matchMedia?: unknown }).matchMedia
  window.localStorage.clear()
})

async function open(width: number): Promise<void> {
  setWidth(width)
  const services = await createPlanServices(config, { memory: new InMemoryAdapter({ scope: 'thread', namespace: `plan-layout-${Math.random()}` }), hostName: 'browser' })
  const { id } = await services.plans.create('Office move')
  await services.plans.apply(id, [{ op: 'add_task', id: 't1', title: 'Find an office' }, { op: 'add_task', id: 't2', title: 'Sign the lease' }], { by: 'person', label: 'add' })
  render(<PlanApp services={services} />)
  await screen.findByDisplayValue('Find an office')
}

const rail = () => within(screen.getByRole('navigation'))

describe('Plan layouts', () => {
  it('on a phone keeps Plan, Task and Aielia in the bar and the rest under More', async () => {
    await open(390)
    expect(rail().getAllByRole('button').map((b) => b.textContent)).toEqual(['Plan', 'Task', 'Aielia', 'More'])
    fireEvent.click(rail().getByRole('button', { name: 'Task' }))
    expect(screen.getByText('Choose a task in the plan to see its details.')).toBeTruthy()
    fireEvent.click(rail().getByRole('button', { name: 'More' }))
    fireEvent.click(screen.getByRole('button', { name: 'History' }))
    expect(screen.getByRole('region', { name: 'History' })).toBeTruthy()
  })

  it('on a phone shows the chosen task in its own tab, and the graph only to look at', async () => {
    await open(390)
    fireEvent.focus(screen.getByDisplayValue('Find an office'))
    expect(screen.getAllByDisplayValue('Find an office')).toHaveLength(1)
    fireEvent.click(rail().getByRole('button', { name: 'Task' }))
    expect(within(screen.getByRole('region', { name: 'Task' })).getByDisplayValue('Find an office')).toBeTruthy()
    fireEvent.click(rail().getByRole('button', { name: 'Plan' }))
    fireEvent.click(screen.getByRole('button', { name: 'Graph' }))
    expect(screen.queryByRole('img', { name: /Drag a box onto another/ })).toBeNull()
  })

  it('on a desktop has every side tab in the rail and can draw dependencies', async () => {
    await open(1280)
    expect(rail().queryByRole('button', { name: 'Task' })).toBeNull()
    expect(rail().queryByRole('button', { name: 'More' })).toBeNull()
    expect(rail().getByRole('button', { name: 'History' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Graph' }))
    expect(screen.getByRole('img', { name: /Drag a box onto another/ })).toBeTruthy()
  })
})

describe('PlanHost', () => {
  it('opens Plan inside the desktop app', async () => {
    render(<PlanHost config={config} onClose={() => undefined} onSwitch={() => undefined} />)
    expect(await screen.findByRole('button', { name: 'New plan' })).toBeTruthy()
  })
})
