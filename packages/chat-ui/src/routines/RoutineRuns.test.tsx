import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createRoutine } from '@buildaharness/aielia'
import { InMemoryAdapter, type ILLMClient } from '@buildaharness/runtime'
import { createTransportProvider } from '@buildaharness/runtime/mail'
import { afterEach, describe, expect, it } from 'vitest'
import { RoutinesApp } from './RoutinesApp'
import { createRoutinesServices } from './routines-services'

afterEach(cleanup)

async function open() {
  const sent: unknown[] = []
  const client = { callChatStructured: async () => ({ content: JSON.stringify({ subject: 'Seeds', body: 'New seeds.' }) }) } as unknown as ILLMClient
  const model = { client, pricing: { backend: 'proxy', model: 'm' } } as const
  const services = createRoutinesServices(
    { routines: new InMemoryAdapter(), runs: new InMemoryAdapter() },
    { model: () => model, canSend: true, steps: { mailSend: { provider: createTransportProvider(async (m) => { sent.push(m); return { ok: true } as never }) } } },
  )
  await services.store.update('r1', () => ({
    ...createRoutine({ id: 'r1', name: 'Weekly' }),
    steps: [
      { id: 'draft', order: 0, title: 'Draft', type: 'write_email' as const, instructions: 'Say hello.', inputs: [] },
      { id: 'send', order: 1, title: 'Send', type: 'send_email' as const, draft: 'draft', to: ['sam@example.org'] },
    ],
  }))
  render(<RoutinesApp desktop services={services} />)
  await screen.findByRole('heading', { name: /Weekly/ })
  return { services, sent }
}
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }))

describe('runs and approvals', () => {
  it('tests without sending, then shows what waits, takes a correction and sends it on approve', async () => {
    const { services, sent } = await open()
    click('Test (sends nothing)')
    await screen.findByText(/Test, nothing sent/, { selector: 'summary' })
    expect(sent).toEqual([])

    click('Run now')
    fireEvent.click(await screen.findByRole('button', { name: 'Waiting (1)' }))
    const waiting = within(await screen.findByRole('list', { name: 'Waiting' }))
    await waiting.findByText(/New seeds\./)
    click('Edit')
    fireEvent.change(waiting.getByLabelText('Message'), { target: { value: 'Peas are in.' } })
    click('Save changes')
    await waiting.findByRole('button', { name: 'Approve' })
    await waiting.findByText(/Peas are in\./)
    expect(sent).toEqual([])
    click('Approve')
    await screen.findByText('Nothing is waiting for you.')
    expect(sent).toHaveLength(1)
    expect(JSON.stringify(sent[0])).toContain('Peas are in.')
    expect((await services.store.runsOf('r1')).map((r) => r.state).sort()).toEqual(['done', 'done'])
  })

  it('allows sending without asking only after the dialog is confirmed', async () => {
    const { services } = await open()
    const allowance = async () => (await services.store.list()).items[0]!.allowance
    click('Allow sending without asking')
    click('No')
    expect(await allowance()).toBeUndefined()
    click('Allow sending without asking')
    click('Send without asking')
    await waitFor(async () => expect((await allowance())?.recipients).toEqual(['sam@example.org']))
    fireEvent.click(await screen.findByRole('button', { name: 'Ask before sending' }))
    await waitFor(async () => expect(await allowance()).toBeUndefined())
  })
})
