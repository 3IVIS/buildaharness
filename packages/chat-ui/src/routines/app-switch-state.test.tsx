/** Another app takes the Routines screen away; which part was open and a run under way must still be there on the way back. */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createRoutine } from '@buildaharness/aielia'
import { InMemoryAdapter, type ILLMClient } from '@buildaharness/runtime'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { RoutinesApp } from './RoutinesApp'
import { createRoutinesServices, type RoutinesServices } from './routines-services'

afterEach(cleanup)
beforeEach(() => localStorage.clear())
const make = () => createRoutinesServices({ routines: new InMemoryAdapter(), runs: new InMemoryAdapter() })

async function newRoutine(services: RoutinesServices): Promise<void> {
  render(<RoutinesApp services={services} />)
  fireEvent.click((await screen.findAllByRole('button', { name: 'New routine' }))[0]!)
  await screen.findByRole('heading', { name: 'New routine' })
}

describe('Routines after switching apps', () => {
  it('opens on the part that was open', async () => {
    const services = make()
    await newRoutine(services)
    fireEvent.click(screen.getByRole('button', { name: /^Runs/ }))
    cleanup()
    render(<RoutinesApp services={services} />)
    expect(await screen.findByRole('button', { name: /^Runs/ })).toHaveAttribute('aria-pressed', 'true')
  })

  it('still says a run is under way, does not offer it again, and notices its end', async () => {
    const client = { callChatStructured: async () => ({ content: '{}' }) } as unknown as ILLMClient
    const services = createRoutinesServices({ routines: new InMemoryAdapter(), runs: new InMemoryAdapter() }, { model: () => ({ client, pricing: { backend: 'proxy', model: 'm' } }), canSend: true })
    let end: () => void = () => undefined
    const slow: RoutinesServices = { ...services, runNow: () => new Promise<never>((_, reject) => { end = () => reject(new Error('over')) }) }
    await services.store.update('r1', () => ({ ...createRoutine({ id: 'r1', name: 'Weekly' }), steps: [
      { id: 'draft', order: 0, title: 'Draft', type: 'write_email' as const, instructions: 'Say hello.', inputs: [] },
      { id: 'send', order: 1, title: 'Send', type: 'send_email' as const, draft: 'draft', to: ['sam@example.org'] },
    ] }))
    cleanup()
    render(<RoutinesApp desktop services={slow} />)
    await screen.findByRole('heading', { name: /Weekly/ })
    fireEvent.click(screen.getByRole('button', { name: 'Test (sends nothing)' }))
    await screen.findByText('Running…')
    cleanup()
    render(<RoutinesApp desktop services={slow} />)
    await screen.findByText('Running…')
    for (const button of screen.getAllByRole('button', { name: /^Test|^Run now/ })) expect(button).toBeDisabled()
    end()
    await waitFor(() => expect(screen.queryByText('Running…')).toBeNull())
  })
})
