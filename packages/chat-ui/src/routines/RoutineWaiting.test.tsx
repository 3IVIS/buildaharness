import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createRoutine } from '@buildaharness/aielia'
import { InMemoryAdapter, type ILLMClient } from '@buildaharness/runtime'
import { createTransportProvider } from '@buildaharness/runtime/mail'
import { afterEach, describe, expect, it } from 'vitest'
import { RoutinesApp } from './RoutinesApp'
import { createRoutinesServices } from './routines-services'

afterEach(() => { cleanup(); window.localStorage.clear() })

/** A routine that drafts and sends, already run once, so that an email waits. */
async function waitingApp(send: () => Promise<unknown> = async () => ({ ok: true })) {
  const client = { callChatStructured: async () => ({ content: JSON.stringify({ subject: 'Seeds', body: 'New seeds.' }) }) } as unknown as ILLMClient
  const model = { client, pricing: { backend: 'proxy', model: 'm' } } as const
  const services = createRoutinesServices(
    { routines: new InMemoryAdapter(), runs: new InMemoryAdapter() },
    { model: () => model, canSend: true, steps: { mailSend: { provider: createTransportProvider(send as never) } } },
  )
  await services.store.update('r1', () => ({
    ...createRoutine({ id: 'r1', name: 'Weekly' }),
    steps: [
      { id: 's1', order: 0, title: 'Draft', type: 'write_email' as const, instructions: 'Say hello.', inputs: [] },
      { id: 's2', order: 1, title: 'Send the news', type: 'send_email' as const, draft: 's1', to: ['sam@example.org'] },
    ],
  }))
  await services.runNow('r1', 'person')
  render(<RoutinesApp desktop services={services} />)
  await screen.findByRole('heading', { name: /Weekly/ })
  return services
}
const openWaiting = async () => {
  fireEvent.click(await screen.findByRole('button', { name: 'Waiting (1)' }))
  const list = await screen.findByRole('list', { name: 'Waiting' })
  await within(list).findByRole('button', { name: 'Approve' })
  return list
}
const press = (name: string) => {
  const button = screen.getByRole('button', { name })
  button.focus()
  fireEvent.click(button)
}
const refused = async () => { throw new Error('the mail server said no') }

describe('waiting emails', () => {
  it('keeps an unsaved rewrite while another tab is looked at, so the old text cannot be approved by mistake', async () => {
    await waitingApp()
    await openWaiting()
    press('Edit')
    const box = () => within(screen.getByRole('list', { name: 'Waiting' })).getByLabelText('Message')
    fireEvent.change(box(), { target: { value: 'Do not order yet.' } })
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
    expect(screen.queryByRole('list', { name: 'Waiting' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Waiting (1)' }))
    await screen.findByRole('list', { name: 'Waiting' })
    await waitFor(() => expect(box()).toHaveValue('Do not order yet.'))
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await screen.findByRole('button', { name: 'Approve' })
  })

  it('keeps a failed Approve on the Waiting panel, in the step\'s own name', async () => {
    await waitingApp(refused)
    await openWaiting()
    press('Approve')
    const alert = await within(screen.getByRole('complementary')).findByRole('alert')
    expect(alert.textContent).toMatch(/Send the news.*mail server said no/s)
    expect(alert.textContent).not.toMatch(/node|s2/)
    expect(screen.queryByText('Nothing is waiting for you.')).toBeNull()
    await waitFor(() => expect(document.activeElement).toBe(within(screen.getByRole('complementary')).getByRole('alert')))
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    await screen.findByText('Nothing is waiting for you.')
  })

  it('names the failed step in the headline and status line', async () => {
    await waitingApp(refused)
    await openWaiting()
    press('Approve')
    await within(screen.getByRole('complementary')).findByRole('alert')
    fireEvent.click(screen.getByRole('button', { name: 'Runs' }))
    await screen.findByRole('list', { name: 'Runs' })
    expect(document.body.textContent).not.toMatch(/at node|"s2"/)
    expect(document.querySelector('.routine-status')!.textContent).toContain('Send the news')
  })

  it('says a discarded send was not sent, not that it waits', async () => {
    await waitingApp()
    await openWaiting()
    press('Discard')
    const none = await screen.findByText('Nothing is waiting for you.')
    await waitFor(() => expect(document.activeElement).toBe(none))
    fireEvent.click(screen.getByRole('button', { name: 'Runs' }))
    const runs = await screen.findByRole('list', { name: 'Runs' })
    expect(runs.textContent).not.toMatch(/waiting for approval/)
    expect(runs.textContent).toContain('not sent')
  })

  it('keeps the keyboard on the panel after Approve', async () => {
    await waitingApp()
    await openWaiting()
    press('Approve')
    const none = await screen.findByText('Nothing is waiting for you.')
    await waitFor(() => expect(document.activeElement).toBe(none))
  })
})

describe('focus', () => {
  it('stays on undo and redo', async () => {
    await waitingApp()
    fireEvent.click(screen.getByRole('button', { name: 'Description' }))
    const box = screen.getByRole('textbox', { name: 'Description' })
    fireEvent.change(box, { target: { value: 'News' } })
    fireEvent.keyDown(box, { key: 'Enter' })
    await screen.findByRole('button', { name: 'Undo last change' })
    press('Undo last change')
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Redo' })))
    press('Redo')
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Undo last change' })))
  })

  it('goes to the routine\'s name after picking a starter', async () => {
    const services = createRoutinesServices({ routines: new InMemoryAdapter(), runs: new InMemoryAdapter() }, {})
    render(<RoutinesApp desktop services={services} />)
    const starters = await screen.findByRole('list', { name: 'Starting points' })
    const first = within(starters).getAllByRole('button')[0]!
    first.focus()
    fireEvent.click(first)
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Routine name' })))
    cleanup()
    const empty = createRoutinesServices({ routines: new InMemoryAdapter(), runs: new InMemoryAdapter() }, {})
    await empty.store.update('e', () => createRoutine({ id: 'e', name: 'New routine' }))
    render(<RoutinesApp desktop services={empty} />)
    const pick = within(await screen.findByRole('list', { name: 'Starting points' })).getAllByRole('button')[0]!
    pick.focus()
    fireEvent.click(pick)
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Routine name' })))
  })
})
