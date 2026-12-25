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

  it('offers the pretend-changed switch only where a step asks whether something changed, on by default, and passes it on', async () => {
    await open()
    expect(screen.queryByRole('checkbox', { name: /pretend the page changed/ })).toBeNull()
    cleanup()
    const services = createRoutinesServices({ routines: new InMemoryAdapter(), runs: new InMemoryAdapter() }, { steps: { web: { resolve: async () => ['93.184.216.34'] } } })
    await services.store.update('r1', () => ({
      ...createRoutine({ id: 'r1', name: 'Watch' }),
      steps: [
        { id: 'page', order: 0, title: 'Page', type: 'fetch_page' as const, url: 'https://seeds.example/p' },
        { id: 'changed', order: 1, title: 'Changed', type: 'changed_since_last' as const, input: 'page' },
      ],
    }))
    const asked: unknown[] = []
    render(<RoutinesApp desktop services={{ ...services, runNow: async (...args) => { asked.push(args) } }} />)
    const box = await screen.findByRole('checkbox', { name: /pretend the page changed/ }) as HTMLInputElement
    expect(box.checked).toBe(true)
    fireEvent.click(box)
    click('Test (sends nothing)')
    await waitFor(() => expect(asked).toEqual([['r1', 'test', { pretendChanged: false }]]))
  })

  it('offers "email me" in settings only where the own address is known, off until ticked', async () => {
    await open()
    click('Settings')
    await screen.findByRole('heading', { name: 'Your data' })
    expect(screen.queryByRole('checkbox', { name: /Email me/ })).toBeNull()
    cleanup()
    const services = createRoutinesServices({ routines: new InMemoryAdapter(), runs: new InMemoryAdapter() },
      { canSend: true, ownAddress: 'me@example.org', steps: { mailSend: { provider: createTransportProvider(async () => ({ ok: true }) as never) } } })
    render(<RoutinesApp desktop services={services} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Settings' }))
    const box = await screen.findByRole('checkbox', { name: 'Email me at me@example.org' }) as HTMLInputElement
    expect(box.checked).toBe(false)
    fireEvent.click(box)
    await waitFor(() => expect(box.checked).toBe(true))
    expect((await services.runner().emailMe()).on).toBe(true)
  })

  it('allows sending without asking only after the dialog is confirmed', async () => {
    const { services } = await open()
    const allowance = async () => (await services.store.list()).items[0]!.allowance
    click('Allow sending without asking')
    // Enter alone grants nothing: the keyboard is on Cancel
    expect(document.activeElement?.textContent).toBe('Cancel')
    click('Cancel')
    expect(await allowance()).toBeUndefined()
    click('Allow sending without asking')
    click('Send without asking')
    await waitFor(async () => expect((await allowance())?.recipients).toEqual(['sam@example.org']))
    fireEvent.click(await screen.findByRole('button', { name: 'Ask before sending' }))
    await waitFor(async () => expect(await allowance()).toBeUndefined())
  })
})
