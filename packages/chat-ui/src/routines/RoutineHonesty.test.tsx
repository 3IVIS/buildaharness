import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createRoutine } from '@buildaharness/aielia'
import { InMemoryAdapter, type ILLMClient } from '@buildaharness/runtime'
import { afterEach, describe, expect, it } from 'vitest'
import { RoutinesApp } from './RoutinesApp'
import { createRoutinesServices, type RoutinesServices } from './routines-services'
import { createSampleRoutinesServices } from './sample-routines'

afterEach(cleanup)
const button = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement

describe('what the web page says it can do', () => {
  it('has no switch or "on" count, and says in plain words why the sample cannot be run', async () => {
    render(<RoutinesApp services={await createSampleRoutinesServices()} />)
    await screen.findByRole('heading', { name: /Price watch/ })
    expect(screen.queryByRole('button', { name: 'Turn on' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Allow sending without asking' })).toBeNull()
    expect(screen.queryByText(/\d+ on ·/)).toBeNull()
    expect(button('Run now').disabled).toBe(true)
    expect(button('Test (sends nothing)').disabled).toBe(true)
    expect(screen.getByText(/It cannot be run or tested here: reading web pages is not possible here; steps that use a model need your AI key\./)).toBeTruthy()
  })

  it('does not promise an earlier value the steps never pass on', async () => {
    const services = await createSampleRoutinesServices()
    const runs = await services.store.runsOf('sample-price-watch')
    expect(JSON.stringify(runs)).not.toContain('It was 49')
  })
})

const reply = { operations: [], ask: '', reply: 'Nothing to do.', intent: 'change' }
const client = {
  callChatStructured: async (_m: unknown, _t: unknown, o: { onUsage?: (u: unknown) => void }) => {
    o?.onUsage?.({ inputTokens: 1000, outputTokens: 1000, costUsd: 0.25 })
    return { content: JSON.stringify(reply) }
  },
} as unknown as ILLMClient

describe('spend and switched-off routines', () => {
  it('counts what chat costs in the header', async () => {
    const services: RoutinesServices = createRoutinesServices(
      { routines: new InMemoryAdapter(), runs: new InMemoryAdapter() },
      { chat: (counted) => ({ llm: counted(client), model: 'm', suggestions: [], setModel: () => {}, assistant: async () => ({ turn: async () => ({}) as never }) }) },
    )
    await services.chat!()!.llm.callChatStructured([{ role: 'user', content: 'hi' }])
    expect((await services.spend()).usd).toBeGreaterThan(0)
    render(<RoutinesApp services={services} />)
    await waitFor(() => expect(screen.getByLabelText(/Spent so far in this browser: \$0\.25/)).toBeTruthy())
  })

  it('says on the routine why it was switched off, and can pause everything', async () => {
    const state = new InMemoryAdapter()
    const services = createRoutinesServices({ routines: new InMemoryAdapter(), runs: new InMemoryAdapter(), state })
    await services.store.update('r1', () => createRoutine({ id: 'r1', name: 'Weekly' }))
    await state.set('runner:off:r1', 'switched off after 3 failed runs in a row')
    render(<RoutinesApp desktop services={services} />)
    expect((await screen.findByRole('alert')).textContent).toMatch(/switched off after 3 failed runs/)
    // one click in the header's menu, with no panel open
    fireEvent.click(screen.getByLabelText('Routines menu'))
    fireEvent.click(button('Pause all routines'))
    await screen.findByText(/All paused/)
    expect(await services.runner().paused()).toBe(true)
    fireEvent.click(button('Resume routines'))
    await waitFor(async () => expect(await services.runner().paused()).toBe(false))
  })
})
