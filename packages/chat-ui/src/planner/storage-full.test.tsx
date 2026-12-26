import { afterEach, describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { resolveConfig } from '@buildaharness/aielia'
import { InMemoryAdapter } from '@buildaharness/runtime'
import { resetChatSessions } from '../shared-ui/useChatColumn'
import { createPlanServices } from './plan-services'
import { PlanApp } from './PlanApp'

afterEach(() => resetChatSessions())

describe('a plan screen whose storage is full', () => {
  it('says the chat could not be saved', async () => {
    const memory = new InMemoryAdapter()
    const services = await createPlanServices(resolveConfig({}).config, { memory, hostName: 'browser' })
    await services.plans.create()
    const set = memory.set.bind(memory)
    memory.set = (key, value, mode) => (key.includes('chat-lines') ? Promise.reject(new Error('No room left')) : set(key, value, mode))
    render(<PlanApp services={services} />)
    const box = await screen.findByRole('textbox', { name: 'Message' })
    const { fireEvent } = await import('@testing-library/react')
    fireEvent.change(box, { target: { value: 'hello' } })
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(await screen.findByText(/The chat could not be saved.*No room left/)).toBeTruthy()
  })
})
