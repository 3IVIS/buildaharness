import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { RoutineContextPort } from '@buildaharness/aielia'
import type { ILLMClient } from '@buildaharness/runtime'
import { afterEach, describe, expect, it } from 'vitest'
import { RoutinesApp } from './RoutinesApp'
import type { RoutinesServices } from './routines-services'
import { createSampleRoutinesServices } from './sample-routines'
import { NO_MODEL } from './useRoutineChat'

const realMatchMedia = window.matchMedia
afterEach(() => {
  cleanup()
  window.matchMedia = realMatchMedia
  window.localStorage.clear()
})

async function show(services: RoutinesServices) {
  render(<RoutinesApp services={services} />)
  await screen.findByRole('heading', { name: /Price watch/ })
}
const say = (text: string) => {
  fireEvent.change(screen.getByLabelText('Message'), { target: { value: text } })
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))
}

describe('the chat column', () => {
  it('opens the sample with its recorded runs and, with no key, says how to add one', async () => {
    const services = await createSampleRoutinesServices()
    expect(await services.store.runsOf('sample-price-watch')).toHaveLength(2)
    await show(services)
    say('add a step')
    expect(await screen.findByText(NO_MODEL)).toBeTruthy()
    expect((await services.store.get('sample-price-watch') as { value: { steps: unknown[] } }).value.steps).toHaveLength(4)
  })

  it('offers the way to the key box where the screen has one', async () => {
    render(<RoutinesApp services={await createSampleRoutinesServices()} connection={{ value: { provider: 'openrouter', apiKey: '' }, onSave: () => undefined }} />)
    await screen.findByRole('heading', { name: /Price watch/ })
    say('add a step')
    fireEvent.click(await screen.findByRole('button', { name: 'Add key' }))
    await waitFor(() => expect(document.activeElement?.getAttribute('type')).toBe('password'))
  })

  it('keeps what was said across a reload', async () => {
    const services = await createSampleRoutinesServices()
    await show(services)
    say('add a step')
    await screen.findByText(NO_MODEL)
    cleanup()
    await show(services)
    expect(await screen.findByText('add a step')).toBeTruthy()
  })

  it('sends the chosen run to the answer turn', async () => {
    const asked: [string, string | undefined][] = []
    const sample = await createSampleRoutinesServices()
    const services: RoutinesServices = {
      ...sample,
      chat: () => ({
        llm: {} as ILLMClient,
        model: 'm',
        suggestions: [],
        setModel: () => undefined,
        assistant: async (port: RoutineContextPort) => ({
          turn: async (message: string) => {
            asked.push([message, port.focusRunId?.()])
            return { status: 'cancelled' } as never
          },
        }),
      }),
    }
    await show(services)
    fireEvent.click(screen.getByRole('button', { name: 'Runs' }))
    fireEvent.click(screen.getAllByRole('button', { name: 'Explain this run', hidden: true })[0])
    await waitFor(() => expect(asked).toEqual([['Explain this run.', 'sample-run-2']]))
    expect(await screen.findByText('Stopped.')).toBeTruthy()
  })

  it('on a phone shows run records only: no chat and no editing', async () => {
    window.matchMedia = ((query: string) => ({ matches: false, media: query })) as unknown as typeof window.matchMedia
    await show(await createSampleRoutinesServices())
    expect(screen.getByRole('list', { name: 'Runs' })).toBeTruthy()
    expect(screen.queryByLabelText('Message')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Run now' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Steps' })).toBeNull()
  })

  it('makes a change with undo, and shows one first under Suggest changes', async () => {
    const sample = await createSampleRoutinesServices()
    let name = 'Lamp watch'
    const llm = {
      callChatStructured: async (messages: { content: string }[]) =>
        messages[0].content.includes('decide what it asks for')
          ? { content: JSON.stringify({ intent: 'change' }) }
          : { content: JSON.stringify({ operations: [{ op: 'update_routine', name }], ask: '', reply: '' }) },
    } as unknown as ILLMClient
    const services: RoutinesServices = { ...sample, chat: () => ({ llm, model: 'm', suggestions: [], setModel: () => undefined, assistant: async () => { throw new Error('not used') } }) }
    const stored = async () => (await sample.store.get('sample-price-watch') as { value: { name: string } }).value.name
    await show(services)
    say('call it Lamp watch')
    fireEvent.click(await screen.findByRole('button', { name: 'Undo last change' }))
    await screen.findByText('The change was undone.')
    expect(await stored()).toBe('Price watch')

    name = 'Desk watch'
    fireEvent.change(screen.getByLabelText('When I ask for a change'), { target: { value: 'suggest' } })
    say('call it Desk watch')
    const accept = await screen.findByRole('button', { name: 'Accept' })
    expect(await stored()).toBe('Price watch')
    fireEvent.click(accept)
    await screen.findByRole('heading', { name: /Desk watch/ })
    expect(await stored()).toBe('Desk watch')
  })

  it('keeps each routine its own conversation', async () => {
    const services = await createSampleRoutinesServices()
    await show(services)
    say('add a step')
    await screen.findByText(NO_MODEL)
    fireEvent.click(screen.getAllByRole('button', { name: /^Routines$/, hidden: true })[0]!)
    fireEvent.click((await screen.findAllByRole('button', { name: 'New routine', hidden: true }))[0]!)
    await screen.findByRole('heading', { name: /New routine/ })
    await waitFor(() => expect(screen.queryByText(NO_MODEL)).toBeNull())
    fireEvent.click(screen.getAllByRole('button', { name: 'Price watch', hidden: true })[0]!)
    expect(await screen.findByText(NO_MODEL)).toBeTruthy()
  })
})
