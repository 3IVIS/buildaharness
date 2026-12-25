import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createRoutine } from '@buildaharness/aielia'
import { InMemoryAdapter, type ILLMClient } from '@buildaharness/runtime'
import { createTransportProvider } from '@buildaharness/runtime/mail'
import { afterEach, describe, expect, it } from 'vitest'
import { RoutinesApp } from './RoutinesApp'
import { createRoutinesServices } from './routines-services'

afterEach(() => { cleanup(); window.localStorage.clear() })

/** One email waiting, over a mail server that answers only when told to. `fresh` hands out a new model object each time, which makes a new runner per press. */
async function slowApp(fresh: boolean) {
  const sent: unknown[] = []
  let deliver = (): void => {}
  const held = new Promise<void>((done) => { deliver = done })
  const client = { callChatStructured: async () => ({ content: JSON.stringify({ subject: 'Seeds', body: 'New seeds.' }) }) } as unknown as ILLMClient
  const model = { client, pricing: { backend: 'proxy', model: 'm' } } as const
  const services = createRoutinesServices(
    { routines: new InMemoryAdapter(), runs: new InMemoryAdapter() },
    { model: () => (fresh ? { ...model } : model), canSend: true, steps: { mailSend: { provider: createTransportProvider((async (mail: unknown) => { sent.push(mail); await held; return { ok: true } }) as never) } } },
  )
  await services.store.update('r1', () => ({
    ...createRoutine({ id: 'r1', name: 'Weekly' }),
    steps: [
      { id: 's1', order: 0, title: 'Draft', type: 'write_email' as const, instructions: 'Say hello.', inputs: [] },
      { id: 's2', order: 1, title: 'Send the news', type: 'send_email' as const, draft: 's1', to: ['sam@example.org'] },
    ],
  }))
  await services.runNow('r1', 'person')
  const view = render(<RoutinesApp desktop services={services} />)
  await screen.findByRole('heading', { name: /Weekly/ })
  return { services, sent, deliver: () => deliver(), view }
}
const openWaiting = async () => {
  fireEvent.click(await screen.findByRole('button', { name: /^Waiting/ }))
  const list = await screen.findByRole('list', { name: 'Waiting' })
  await within(list).findByRole('button', { name: 'Approve' })
}
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name })
const expectBusy = () => {
  for (const name of ['Approve', 'Edit', 'Discard']) expect(button(name).disabled).toBe(true)
  expect(document.body.textContent).not.toMatch(/may have been sent|already being run|Not sent/i)
}
const expectSentOnce = async (sent: unknown[]) => {
  await screen.findByText('Nothing is waiting for you.')
  expect(sent).toHaveLength(1)
  expect(document.body.textContent).not.toMatch(/may have been sent|already being run|Not sent/i)
}

describe.each([['one runner', false], ['a new runner for each press', true]])('pressing Approve again while the email is being sent, %s', (_, fresh) => {
  it('takes no second press on a double click', async () => {
    const app = await slowApp(fresh)
    await openWaiting()
    fireEvent.click(button('Approve'))
    fireEvent.click(button('Approve'))
    await waitFor(() => expect(app.sent).toHaveLength(1))
    expectBusy()
    app.deliver()
    await expectSentOnce(app.sent)
  })

  it('stays busy when the panel is closed and opened again', async () => {
    const app = await slowApp(fresh)
    await openWaiting()
    fireEvent.click(button('Approve'))
    await waitFor(() => expect(app.sent).toHaveLength(1))
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
    await openWaiting()
    expect(screen.getByRole('list', { name: 'Waiting' }).textContent).toContain('New seeds.')
    expectBusy()
    fireEvent.click(button('Approve'))
    app.deliver()
    await expectSentOnce(app.sent)
  })

  it('stays busy when the whole screen is opened again, and then shows the outcome', async () => {
    const app = await slowApp(fresh)
    await openWaiting()
    fireEvent.click(button('Approve'))
    await waitFor(() => expect(app.sent).toHaveLength(1))
    app.view.unmount()
    render(<RoutinesApp desktop services={app.services} />)
    await openWaiting()
    expectBusy()
    app.deliver()
    await expectSentOnce(app.sent)
  })
})
