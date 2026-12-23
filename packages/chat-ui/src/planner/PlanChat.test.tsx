import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react'
import { InMemoryAdapter, type ILLMClient } from '@buildaharness/runtime'
import { resolveConfig } from '@buildaharness/aielia'
import { PlanApp } from './PlanApp'
import { createPlanServices } from './plan-services'

afterEach(cleanup)
beforeEach(() => localStorage.clear())

const OPS = [
  { op: 'add_task', id: 't2', title: 'Book the movers', duration: 2 },
  { op: 'update_task', id: 't1', duration: 5 },
]

/** Answers the record call with one decision and every change call with the two operations. */
const llm = (): ILLMClient => {
  const answer: ILLMClient['callChatStructured'] = async (messages) => {
    const system = messages.find((m) => m.role === 'system')?.content ?? ''
    if (system.includes('what belongs in its record')) return { content: '{"entries":[{"list":"decisions","text":"Use movers."}]}' }
    return { content: JSON.stringify({ operations: OPS, reply: '' }) }
  }
  return { callChatStructured: answer, callChatSync: async (m, o) => (await answer(m, [], o)).content, callChat: () => { throw new Error('not used') } }
}

async function open() {
  const services = await createPlanServices(resolveConfig({}).config, { memory: new InMemoryAdapter({ scope: 'thread', namespace: `plan-ui-${Math.random()}` }), llm: llm(), hostName: 'browser' })
  const { id } = await services.plans.create('Move')
  await services.plans.apply(id, [{ op: 'add_task', id: 't1', title: 'Permit', duration: 2 }], { by: 'person', label: 'start' })
  render(<PlanApp services={services} />)
  await screen.findByRole('list', { name: 'Tasks' })
  return { services, id, load: async () => (await services.plans.load(id))! }
}

async function suggest() {
  fireEvent.change(screen.getByRole('combobox', { name: /ask|change|mode/i }), { target: { value: 'suggest' } })
  fireEvent.change(screen.getByPlaceholderText('Message Aielia'), { target: { value: 'We need movers, and the permit takes a week.' } })
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))
  return within(await screen.findByRole('region', { name: 'Proposed changes' }))
}

describe('Plan chat column', () => {
  it('previews a batch, marks the changed row, applies only the ticked part and records the decision', async () => {
    const { load } = await open()
    const panel = await suggest()
    expect((await load()).tasks).toHaveLength(1)
    expect(document.querySelectorAll('.outline__row--changed')).toHaveLength(1)
    expect(within(document.querySelector('.outline__row--changed') as HTMLElement).getByDisplayValue('Permit')).toBeTruthy()
    fireEvent.click(panel.getByRole('checkbox', { name: /Change "Permit"/ }))
    fireEvent.click(panel.getByRole('button', { name: 'Accept' }))
    await waitFor(async () => expect((await load()).tasks).toHaveLength(2))
    expect((await load()).tasks[0]!.duration).toBe(2)
    fireEvent.click(screen.getByRole('button', { name: 'Decisions' }))
    expect(await screen.findByText('Use movers.')).toBeTruthy()
  })

  it('changes nothing when the proposal is rejected, and remembers the mode', async () => {
    const { services, load } = await open()
    const panel = await suggest()
    fireEvent.click(panel.getByRole('button', { name: 'Reject' }))
    expect(screen.queryByRole('region', { name: 'Proposed changes' })).toBeNull()
    expect((await load()).tasks).toHaveLength(1)
    expect(await services.settings.getSetting('planner:chat-mode')).toBe('suggest')
  })
})
