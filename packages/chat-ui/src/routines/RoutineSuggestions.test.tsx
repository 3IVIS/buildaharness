import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { Routine } from '@buildaharness/aielia'
import type { ILLMClient } from '@buildaharness/runtime'
import { afterEach, describe, expect, it } from 'vitest'
import { RoutinesApp } from './RoutinesApp'
import type { RoutinesServices } from './routines-services'
import { createSampleRoutinesServices } from './sample-routines'

afterEach(() => {
  cleanup()
  window.localStorage.clear()
})

/** Every message asks for a new name, except one with "fail", whose reading fails. */
async function setup() {
  const sample = await createSampleRoutinesServices()
  const llm = {
    callChatStructured: async (messages: { content: string }[]) => {
      if (messages.some((m) => m.content.includes('fail'))) throw new Error('no connection')
      return messages[0]!.content.includes('decide what it asks for')
        ? { content: JSON.stringify({ intent: 'change' }) }
        : { content: JSON.stringify({ operations: [{ op: 'update_routine', name: 'Desk watch' }], ask: '', reply: '' }) }
    },
  } as unknown as ILLMClient
  const services: RoutinesServices = { ...sample, chat: () => ({ llm, model: 'm', suggestions: [], setModel: () => undefined, assistant: async () => { throw new Error('not used') } }) }
  return services
}

async function show(services: RoutinesServices, name = /Price watch/) {
  render(<RoutinesApp services={services} />)
  await screen.findByRole('heading', { name })
}
const say = (text: string) => {
  fireEvent.change(screen.getByLabelText('Message'), { target: { value: text } })
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))
}
const suggest = async () => {
  fireEvent.change(screen.getByLabelText('When I ask for a change'), { target: { value: 'suggest' } })
  say('call it Desk watch')
  await screen.findByRole('button', { name: 'Accept' })
}
const open = async (name: RegExp) => {
  fireEvent.click(screen.getAllByRole('button', { name: /^Routines$/, hidden: true })[0]!)
  const list = await screen.findByRole('list', { name: 'Routines', hidden: true })
  fireEvent.click(within(list).getByRole('button', { name, hidden: true }))
  await screen.findByRole('heading', { name })
}
const stored = (services: RoutinesServices, id: string) => services.chatMemory.get(`routines:chat-waiting:proposal:${id}`)

describe('suggestions and undo', () => {
  it('keeps a waiting suggestion when a later message fails or changes nothing', async () => {
    const services = await setup()
    await show(services)
    await suggest()
    say('fail please')
    await screen.findByText(/no connection/)
    expect(screen.getByRole('button', { name: 'Accept' })).toBeTruthy()
    expect(await stored(services, 'sample-price-watch')).toBeTruthy()
  })

  it('keeps one for each routine, and deleting a routine removes its own', async () => {
    const services = await setup()
    const other = { ...((await services.store.get('sample-price-watch')) as { value: Routine }).value, id: 'other', name: 'Zulu' }
    await services.store.update('other', () => other)
    await show(services)
    await suggest()
    await open(new RegExp(other.name))
    expect(screen.queryByRole('button', { name: 'Accept' })).toBeNull()
    await suggest()
    await open(/Price watch/)
    expect(await screen.findByRole('button', { name: 'Accept' })).toBeTruthy()
    await open(new RegExp(other.name))
    expect(await stored(services, 'sample-price-watch')).toBeTruthy()
    expect(await stored(services, other.id)).toBeTruthy()
    const menu = document.querySelector('.plan-main .routine-actions details') ?? document.querySelector('.plan-main details.routine-actions')
    ;(menu as HTMLDetailsElement | null)?.setAttribute('open', '')
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete' }))
    await waitFor(async () => expect(await stored(services, other.id)).toBeFalsy())
    expect(await stored(services, 'sample-price-watch')).toBeTruthy()
  })

  it('delete all removes the stored suggestion', async () => {
    const services = await setup()
    await show(services)
    await suggest()
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
    fireEvent.click(screen.getByRole('button', { name: 'Delete all routines' }))
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete' }))
    await screen.findByText('No routine yet')
    expect(await stored(services, 'sample-price-watch')).toBeFalsy()
    expect(screen.queryByRole('button', { name: 'Accept' })).toBeNull()
  })

  it('refuses a kept suggestion once the routine was changed', async () => {
    const services = await setup()
    await show(services)
    await suggest()
    await services.store.update('sample-price-watch', (r) => r && { ...r, name: 'Edited meanwhile', revision: r.revision + 1 })
    fireEvent.click(screen.getByRole('button', { name: 'Accept' }))
    await screen.findByText(/edited in the meantime/)
  })

  it('still offers Undo after a reload', async () => {
    const services = await setup()
    await show(services)
    say('call it Desk watch')
    await screen.findByRole('button', { name: 'Undo last change' })
    cleanup()
    await show(services, /Desk watch/)
    fireEvent.click(await screen.findByRole('button', { name: 'Undo last change' }))
    await screen.findByText('The change was undone.')
    await screen.findByRole('heading', { name: /Price watch/ })
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Undo last change' })).toBeNull())
  })
})
