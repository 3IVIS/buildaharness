import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createRoutine } from '@buildaharness/aielia'
import { InMemoryAdapter, type ILLMClient } from '@buildaharness/runtime'
import { createTransportProvider } from '@buildaharness/runtime/mail'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RoutinesApp } from './RoutinesApp'
import { createRoutinesServices } from './routines-services'

afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.localStorage.clear() })

function fake() {
  const client = { callChatStructured: async () => ({ content: JSON.stringify({ subject: 'Seeds', body: 'Dear Sam,\nNew seeds.' }) }) } as unknown as ILLMClient
  return createRoutinesServices(
    { routines: new InMemoryAdapter(), runs: new InMemoryAdapter() },
    { model: () => ({ client, pricing: { backend: 'proxy', model: 'm' } }), canSend: true, steps: { mailSend: { provider: createTransportProvider(async () => ({ ok: true }) as never) } } },
  )
}
async function withSteps() {
  const services = fake()
  await services.store.update('r1', () => ({
    ...createRoutine({ id: 'r1', name: 'Weekly' }),
    steps: [
      { id: 'draft', order: 0, title: 'Draft', type: 'write_email' as const, instructions: 'Say hello.', inputs: [] },
      { id: 'send', order: 1, title: 'Send', type: 'send_email' as const, draft: 'draft', to: ['sam@example.org'] },
    ],
  }))
  return services
}
const button = (name: string | RegExp) => screen.getByRole('button', { name })
const click = (name: string | RegExp) => fireEvent.click(button(name))
const header = (name: RegExp) => within(screen.getByRole('list', { name: 'Steps' })).getByRole('button', { name })
const focused = () => document.activeElement as HTMLElement
const atWidth = (width: number) => vi.stubGlobal('matchMedia', (q: string) => ({ matches: width >= Number(/\d+/.exec(q)?.[0]), addEventListener: () => {}, removeEventListener: () => {} }))

describe('where the keyboard goes', () => {
  it('goes back to the step after saving, cancelling or Escape, and Escape on the header closes it', async () => {
    render(<RoutinesApp desktop services={await withSteps()} />)
    await screen.findByRole('list', { name: 'Steps' })
    for (const leave of [() => click('Save step'), () => click('Cancel'), () => fireEvent.keyDown(screen.getByLabelText(/^Title/), { key: 'Escape' }), () => fireEvent.keyDown(header(/Draft/), { key: 'Escape' })]) {
      fireEvent.click(header(/Draft/))
      expect(header(/Draft/).getAttribute('aria-expanded')).toBe('true')
      leave()
      expect(header(/Draft/).getAttribute('aria-expanded')).toBe('false')
      expect(focused()).toBe(header(/Draft/))
    }
  })

  it('goes to the new step\'s first field, and to a neighbour when a step is removed', async () => {
    render(<RoutinesApp desktop services={await withSteps()} />)
    await screen.findByRole('list', { name: 'Steps' })
    click('+ Add step')
    click('Save a note')
    await waitFor(() => expect(focused()).toBe(screen.getByLabelText(/^Title/)))
    click('Remove step 3')
    expect(focused()).toBe(header(/Send/))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Remove step 3' })).toBeNull())
    expect(focused()).toBe(header(/Send/))
  })

  it('goes back to the schedule line and to the name after leaving their editors', async () => {
    render(<RoutinesApp desktop services={await withSteps()} />)
    await screen.findByRole('list', { name: 'Steps' })
    click('Schedule and limits')
    click('Cancel')
    expect(focused()).toBe(button('Schedule and limits'))
    click('Routine name')
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Routine name' }), { key: 'Escape' })
    await waitFor(() => expect(focused()).toBe(button('Routine name')))
  })
})

describe('new routines and starters', () => {
  it('numbers new routines, and fills an empty one with a starter instead of leaving it behind', async () => {
    const services = fake()
    render(<RoutinesApp desktop services={services} />)
    fireEvent.click((await screen.findAllByRole('button', { name: 'New routine' }))[0]!)
    await screen.findByRole('list', { name: 'Starting points' })
    fireEvent.click(document.querySelector('.routine-listbar > button')!)
    await waitFor(async () => expect((await services.store.list()).items.map((r) => r.name).sort()).toEqual(['New routine', 'New routine 2']))
    fireEvent.click(await screen.findByRole('button', { name: /^Watch a page/ }))
    await waitFor(async () => expect((await services.store.list()).items.map((r) => `${r.name}:${r.steps.length}`).sort()).toEqual(['New routine:0', 'Watch a page:3']))
  })
})

describe('the list and what waits', () => {
  const list = () => screen.queryByRole('list', { name: 'Routines' })

  it('starts with the list open where there is room beside the routine, and keeps it open after a pick', async () => {
    atWidth(1280)
    render(<RoutinesApp desktop services={await withSteps()} />)
    await screen.findByRole('list', { name: 'Routines' })
    fireEvent.click(within(list()!).getByRole('button', { name: 'Weekly' }))
    expect(list()).not.toBeNull()
  })

  it('puts the list away after a pick where it lies over the routine', async () => {
    atWidth(768)
    render(<RoutinesApp desktop services={await withSteps()} />)
    await screen.findByRole('list', { name: 'Steps' })
    expect(list()).toBeNull()
    click('Routines')
    fireEvent.click(within(list()!).getByRole('button', { name: 'Weekly' }))
    await waitFor(() => expect(list()).toBeNull())
  })

  it('opens what waits from the line that counts it, and shows what a step was given in plain words', async () => {
    const services = await withSteps()
    await services.runNow('r1', 'person')
    render(<RoutinesApp desktop services={services} />)
    fireEvent.click(await screen.findByRole('button', { name: '1 waiting for you' }))
    const waiting = within(await screen.findByRole('list', { name: 'Waiting' }))
    expect(waiting.getByRole('listitem').className).toContain('routine-waiting')
    fireEvent.click(await waiting.findByRole('button', { name: 'Edit' }))
    expect(focused()).toBe(waiting.getByLabelText('Subject'))
    fireEvent.click(waiting.getByRole('button', { name: 'Cancel' }))
    expect(focused()).toBe(waiting.getByRole('button', { name: 'Edit' }))
    click('Runs')
    const given = [...document.querySelectorAll('.routine-runs pre')].map((p) => p.textContent).join('\n')
    expect(given).toContain('Subject: Seeds\n\nDear Sam,\nNew seeds.')
    expect(given).not.toMatch(/\\n|"subject"/)
  })
})
