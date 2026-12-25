import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createRoutine } from '@buildaharness/aielia'
import { InMemoryAdapter, type ILLMClient } from '@buildaharness/runtime'
import { afterEach, describe, expect, it } from 'vitest'
import { RoutinesApp } from './RoutinesApp'
import { createRoutinesServices } from './routines-services'

afterEach(cleanup)
const click = async (name: string | RegExp) => fireEvent.click(await screen.findByRole('button', { name }))

const client = { callChatStructured: async () => ({ content: JSON.stringify({ subject: 'Lamp', body: 'Now 42 EUR.' }) }) } as unknown as ILLMClient
const make = () => createRoutinesServices({ routines: new InMemoryAdapter(), runs: new InMemoryAdapter() }, { model: () => ({ client, pricing: { backend: 'proxy', model: '' } }) })

describe('the routine screen', () => {
  it('begins from a starter on an empty screen, and undoes and redoes a change', async () => {
    const services = make()
    render(<RoutinesApp services={services} />)
    await click(/Watch a page/)
    await screen.findByRole('heading', { name: /Watch a page/ })
    const steps = async () => (await services.store.list()).items[0]!.steps.length
    expect(await steps()).toBe(3)
    await click('Remove step 3')
    await waitFor(async () => expect(await steps()).toBe(2))
    await click('Undo last change')
    await waitFor(async () => expect(await steps()).toBe(3))
    await click('Redo')
    await waitFor(async () => expect(await steps()).toBe(2))
    expect(document.querySelector('.routine-status')!.textContent).toBe('Not run yet')
  })

  it('tries a routine on pasted page text and shows the whole email, with a status and history in words', async () => {
    const services = make()
    await services.store.update('r1', () => ({
      ...createRoutine({ id: 'r1', name: 'Lamp' }),
      steps: [
        { id: 'page', order: 0, title: 'Page', type: 'fetch_page' as const, url: 'https://example.com/lamp' },
        { id: 'draft', order: 1, title: 'Draft', type: 'write_email' as const, instructions: 'Say it.', inputs: ['page'] },
        { id: 'send', order: 2, title: 'Send', type: 'send_email' as const, draft: 'draft', to: ['sam@example.org'] },
      ],
    }))
    render(<RoutinesApp services={services} />)
    fireEvent.click(await screen.findByText('Try it here with your own text'))
    fireEvent.change(screen.getByLabelText(/What the page says/), { target: { value: 'Price: 42 EUR' } })
    await click('Try it (sends nothing)')
    expect(await screen.findByText(/It would ask to send this/)).toBeTruthy()
    expect(screen.getByText(/Test, nothing sent/, { selector: 'summary' })).toBeTruthy()
    // the page cannot be read here, so it cannot simply be run again
    expect((screen.getByRole('button', { name: 'Run again' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('runs a past run again', async () => {
    const services = make()
    await services.store.update('r1', () => ({ ...createRoutine({ id: 'r1', name: 'Note' }), steps: [{ id: 'd', order: 0, title: 'Draft', type: 'write_email' as const, instructions: 'Say it.', inputs: [] }] }))
    render(<RoutinesApp services={services} />)
    await click('Run now')
    await click('Run again')
    await waitFor(async () => expect(await services.store.runsOf('r1')).toHaveLength(2))
  })

  it('shows what changed on a page as old and new words', async () => {
    const services = make()
    await services.store.update('r1', () => ({ ...createRoutine({ id: 'r1', name: 'Lamp' }), steps: [{ id: 'c', order: 0, title: 'Changed', type: 'changed_since_last' as const, input: 'x' }] }))
    await services.store.saveRun({
      formatVersion: 1, id: 'run', routineId: 'r1', revision: 0, trigger: 'schedule', state: 'done', startedAt: Date.now(),
      steps: [{ stepId: 'c', state: 'done', output: JSON.stringify({ yes: true, first: false, diff: '- Price: 49 EUR.\n+ Price: 42 EUR.' }) }],
    })
    render(<RoutinesApp services={services} />)
    await click('Runs')
    const changes = await screen.findByRole('list', { name: 'What changed', hidden: true })
    expect(changes.querySelector('del')?.textContent).toBe('49')
    expect(changes.querySelector('ins')?.textContent).toBe('42')
  })

  it('takes what a page said last time in a try-out and shows the words that differ', async () => {
    const services = make()
    await services.store.update('r1', () => ({
      ...createRoutine({ id: 'r1', name: 'Lamp' }),
      steps: [
        { id: 'page', order: 0, title: 'Page', type: 'fetch_page' as const, url: 'https://example.com/lamp' },
        { id: 'c', order: 1, title: 'Changed', type: 'changed_since_last' as const, input: 'page' },
      ],
    }))
    render(<RoutinesApp services={services} />)
    fireEvent.click(await screen.findByText('Try it here with your own text'))
    fireEvent.change(screen.getByLabelText(/What the page says/), { target: { value: 'Price: 42 EUR.' } })
    fireEvent.change(screen.getByLabelText(/What it said last time/), { target: { value: 'Price: 49 EUR.' } })
    await click('Try it (sends nothing)')
    const changes = await screen.findByRole('list', { name: 'What changed' })
    expect(changes.querySelector('del')?.textContent).toBe('49')
    expect(changes.querySelector('ins')?.textContent).toBe('42')
  })
})
