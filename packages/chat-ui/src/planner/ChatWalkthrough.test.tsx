import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react'
import { InMemoryAdapter, type ILLMClient } from '@buildaharness/runtime'
import { resolveConfig } from '@buildaharness/aielia'
import { PlanApp } from './PlanApp'
import { createPlanServices } from './plan-services'

afterEach(cleanup)
beforeEach(() => localStorage.clear())

/** What the scripted model says next, by the call it is answering. */
interface Script {
  intent?: string
  operations?: unknown[]
  draft?: { questions?: string[]; operations?: unknown[]; reply?: string }
  findings?: unknown[]
}

const script: Script = {}
const calls: string[] = []

const llm = (): ILLMClient => {
  const answer: ILLMClient['callChatStructured'] = async (messages) => {
    const system = messages.find((m) => m.role === 'system')?.content ?? ''
    const say = (kind: string, content: unknown) => (calls.push(kind), { content: typeof content === 'string' ? content : JSON.stringify(content) })
    if (system.startsWith('You read the newest message')) return say('intent', { intent: script.intent, links: [] })
    if (system.includes('what belongs in its record')) return say('record', { entries: [] })
    if (system.startsWith('You turn a message about a project plan')) return say('operations', { operations: script.operations, reply: '' })
    if (system.startsWith('You draft the tasks')) return say('draft', { questions: [], operations: [], reply: '', ...script.draft })
    if (system.startsWith('You review a project plan')) return say('review', { findings: script.findings })
    // The usual assistant reads the message's risk first. HIGH here: the Plan chat has no approve button, so it must still answer.
    if (system.includes(' independent judgments')) return say('risk', { riskLevel: 'HIGH', riskReason: 'would send something' })
    return say('chat', 'The permit is the only task.')
  }
  return {
    callChatStructured: answer,
    callChatSync: async (m, o) => (await answer(m, [], o)).content,
    callChat: async function* (m: Parameters<ILLMClient['callChatSync']>[0]) { yield (await answer(m, [])).content } as unknown as ILLMClient['callChat'],
  }
}

async function open(tasks = true) {
  calls.length = 0
  const services = await createPlanServices(resolveConfig({}).config, { memory: new InMemoryAdapter({ scope: 'thread', namespace: `plan-walk-${Math.random()}` }), llm: llm(), hostName: 'browser' })
  const { id } = await services.plans.create('Move')
  if (tasks) await services.plans.apply(id, [{ op: 'add_task', id: 't1', title: 'Permit', duration: 2 }], { by: 'person', label: 'start' })
  render(<PlanApp services={services} />)
  await screen.findByRole('heading', { name: /move/i }).catch(() => screen.findByDisplayValue('Move'))
  return { services, load: async () => (await services.plans.load(id))! }
}

const box = () => screen.getByPlaceholderText('Message Aielia') as HTMLTextAreaElement
const idle = () => waitFor(() => expect((screen.getByRole('button', { name: 'Review the plan' }) as HTMLButtonElement).disabled).toBe(false))
async function send(text: string, mode?: string) {
  if (mode) fireEvent.change(screen.getByRole('combobox', { name: /ask|change|mode/i }), { target: { value: mode } })
  await idle()
  fireEvent.change(box(), { target: { value: text } })
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))
  await idle()
}
const undo = () => fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
const proposed = () => screen.findByRole('region', { name: 'Proposed changes' })

describe('planning by chat', () => {
  it('answers a question without changing anything, in Auto and in "Just answer"', async () => {
    const { load } = await open()
    script.intent = 'answer'
    await send('What is left to do?')
    await screen.findByText('The permit is the only task.')
    await send('And now?', 'answer')
    expect(calls.filter((c) => c === 'intent')).toHaveLength(1)
    expect(calls).not.toContain('operations')
    expect((await load()).tasks).toHaveLength(1)
  })

  it('drafts an empty plan after one round of questions, previews it, applies and undoes it', async () => {
    const { load } = await open(false)
    script.intent = 'draft'
    script.draft = { questions: ['When do you move?'] }
    await send('I am moving the office.')
    await screen.findByText('When do you move?')
    script.draft = { operations: [{ op: 'add_task', id: 't1', title: 'Pack', duration: 3 }, { op: 'add_task', id: 't2', title: 'Drive', duration: 1 }, { op: 'add_link', from: 't1', to: 't2' }] }
    await send('In May.')
    const panel = within(await proposed())
    expect((await load()).tasks).toHaveLength(0)
    fireEvent.click(panel.getByRole('button', { name: 'Accept' }))
    await waitFor(async () => expect((await load()).tasks).toHaveLength(2))
    await screen.findByDisplayValue('Pack')
    undo()
    await waitFor(async () => expect((await load()).tasks).toHaveLength(0))
  })

  it('applies a small change at once and undoes it; a progress report is only proposed', async () => {
    const { load } = await open()
    script.intent = 'change'
    script.operations = [{ op: 'update_task', id: 't1', duration: 5 }]
    await send('The permit takes a week.')
    await waitFor(async () => expect((await load()).tasks[0]!.duration).toBe(5))
    await waitFor(() => expect(screen.getByText(/Changed 1 task\./)).toBeTruthy())
    expect(screen.queryByRole('region', { name: 'Proposed changes' })).toBeNull()
    undo()
    await waitFor(async () => expect((await load()).tasks[0]!.duration).toBe(2))

    script.intent = 'suggest'
    script.operations = [{ op: 'update_task', id: 't1', status: 'done' }]
    await send('The permit came through.')
    const panel = within(await proposed())
    expect((await load()).tasks[0]!.status).not.toBe('done')
    fireEvent.click(panel.getByRole('button', { name: 'Accept' }))
    await waitFor(async () => expect((await load()).tasks[0]!.status).toBe('done'))
    expect(screen.queryByRole('region', { name: 'Proposed changes' })).toBeNull()
  })

  it('previews a removal asked for in "Change the plan" and refuses it when the plan moved on', async () => {
    const { load } = await open()
    script.operations = [{ op: 'remove_task', id: 't1' }]
    await send('Drop the permit.', 'change')
    const panel = within(await proposed())
    // The person edits the task while the removal waits.
    const title = screen.getByDisplayValue('Permit')
    fireEvent.change(title, { target: { value: 'Permit from the city' } })
    fireEvent.blur(title)
    await waitFor(async () => expect((await load()).tasks[0]!.title).toBe('Permit from the city'))
    fireEvent.click(panel.getByRole('button', { name: 'Accept' }))
    await screen.findByText(/edited in the meantime/)
    expect((await load()).tasks).toHaveLength(1)
  })

  it('reviews from the button and from a message, fixes a finding and undoes the fix', async () => {
    const { load } = await open()
    script.findings = [{ itemId: 't1', kind: 'estimate', severity: 'minor', reason: 'Permits take longer.', ops: [{ op: 'update_task', id: 't1', duration: 10 }] }]
    fireEvent.click(screen.getByRole('button', { name: 'Review the plan' }))
    await screen.findByText(/1 open issue\. They are under Issues/)
    await idle()
    script.intent = 'check'
    await send('Check the whole plan.')
    expect((await load()).issues).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'Issues' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Fix' }))
    await waitFor(async () => expect((await load()).tasks[0]!.duration).toBe(10))
    expect((await load()).issues).toHaveLength(0)
    await screen.findByDisplayValue('Permit')
    undo()
    await waitFor(async () => expect((await load()).tasks[0]!.duration).toBe(2))
    expect((await load()).issues).toHaveLength(1)
  })

  it('breaks the selected task down from the toolbar', async () => {
    const { load } = await open()
    fireEvent.focus(screen.getByDisplayValue('Permit'))
    script.draft = { operations: [{ op: 'add_task', id: 't2', parentId: 't1', title: 'Fill in the form', duration: 1 }] }
    fireEvent.click(screen.getByRole('button', { name: 'Break down the selected task' }))
    fireEvent.click(within(await proposed()).getByRole('button', { name: 'Accept' }))
    await waitFor(async () => expect((await load()).tasks).toHaveLength(2))
    await screen.findByDisplayValue('Fill in the form')
  })
})
