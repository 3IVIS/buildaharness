import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react'
import { handoffFragment, InMemoryAdapter } from '@buildaharness/runtime'
import { resolveConfig } from '@buildaharness/aielia'
import { clearHandoff } from '../handoff'
import { CHAT_KEY, PLAN_KEY, WRITE_KEY } from '../shared-settings'
import { forgetPlanConnection, loadOrSeedPlanConnection } from './plan-config'
import { PlanApp } from './PlanApp'
import { createPlanServices, type PlanServices } from './plan-services'

afterEach(cleanup)
beforeEach(() => localStorage.clear())

const services = (memory = new InMemoryAdapter()): Promise<PlanServices> => createPlanServices(resolveConfig({}).config, { memory, hostName: 'browser' })

describe('PlanApp', () => {
  it('starts empty, creates a plan, names it and keeps it for the next visit', async () => {
    const memory = new InMemoryAdapter()
    render(<PlanApp services={await services(memory)} />)
    fireEvent.click(await screen.findByRole('button', { name: 'New plan' }))
    fireEvent.click(await screen.findByRole('button', { name: /Plan title/ }))
    const box = screen.getByRole('textbox', { name: /Plan title/ })
    fireEvent.change(box, { target: { value: 'Office move' } })
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(await screen.findByText('Office move')).toBeTruthy()
    cleanup()
    render(<PlanApp services={await services(memory)} />)
    expect(await screen.findByText('Office move')).toBeTruthy()
  })

  it('switches between the outline and the timeline', async () => {
    const s = await services()
    const made = await s.plans.create('Alpha')
    await s.plans.apply(made.id, [{ op: 'add_task', id: 't1', title: 'Soup' }], { by: 'person', label: 'seed' })
    render(<PlanApp services={s} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Timeline' }))
    expect(screen.getByRole('button', { name: /^1 Soup: / })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Outline' }))
    expect(screen.getByLabelText('Title of task 1')).toBeTruthy()
  })

  it('lists plans and deletes one only after a yes', async () => {
    const s = await services()
    await s.plans.create('Alpha')
    render(<PlanApp services={s} />)
    await screen.findByText('Alpha')
    fireEvent.click(screen.getByRole('button', { name: 'Plans' }))
    fireEvent.click(screen.getByRole('button', { name: 'Delete Alpha' }))
    expect((await s.plans.list()).length).toBe(1)
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete' }))
    expect(await screen.findByText('No plan yet')).toBeTruthy()
    expect(await s.plans.list()).toEqual([])
  })

  it('keeps the spending cap, and asks for a key only where the page has its own connection', async () => {
    const s = await services()
    render(<PlanApp services={s} />)
    await screen.findByText('No plan yet')
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
    expect(screen.queryByLabelText('Provider')).toBeNull()
    const cap = screen.getByLabelText('Spending cap')
    fireEvent.change(cap, { target: { value: '2' } })
    fireEvent.blur(cap)
    await vi.waitFor(async () => expect((await s.connection.permissions.get()).spendCapUsd).toBe(2))
  })

  it('refuses a model call when no model is connected', async () => {
    const s = await services()
    await expect(s.connection.llm.callChatStructured([], [])).rejects.toThrow('Add your key in Settings')
    // the streamed reply too: it used to fail with "... is not async iterable"
    await expect((async () => { for await (const _ of s.connection.llm.callChat([])) void _ })()).rejects.toThrow('Add your key in Settings')
  })
})

describe('the Plan connection', () => {
  it('starts from a copy of the chat connection, apart from Write, and stays forgotten', () => {
    localStorage.setItem(CHAT_KEY, JSON.stringify({ llmBackend: 'anthropic', apiKey: 'k-chat' }))
    expect(loadOrSeedPlanConnection()?.apiKey).toBe('k-chat')
    expect(localStorage.getItem(PLAN_KEY)).toContain('k-chat')
    expect(localStorage.getItem(WRITE_KEY)).toBeNull()
    forgetPlanConnection()
    expect(loadOrSeedPlanConnection()).toBeUndefined()
  })

  async function lateSoup(): Promise<{ s: PlanServices; id: string; notBefore: () => Promise<string | undefined> }> {
    const s = await services()
    const made = await s.plans.create('Alpha')
    await s.plans.apply(made.id, [{ op: 'set_calendar', projectStart: '2020-01-06' }, { op: 'add_task', id: 't1', title: 'Soup', duration: 2 }, { op: 'add_task', id: 't2', title: 'Bread', duration: 1 }, { op: 'add_link', from: 't1', to: 't2' }], { by: 'person', label: 'seed' })
    return { s, id: made.id, notBefore: async () => (await s.plans.load(made.id))!.tasks[0]!.notBefore }
  }

  it('says what is overdue and moves it to today only after a yes, as one undo step', async () => {
    const { s, notBefore } = await lateSoup()
    render(<PlanApp services={s} />)
    expect(await screen.findByText(/2 overdue/)).toBeTruthy()
    expect(screen.getAllByTitle('Its planned finish has passed').map((e) => e.textContent)).toEqual([expect.stringMatching(/^overdue \d+d$/), expect.stringMatching(/^overdue \d+d$/)])
    fireEvent.click(screen.getByRole('button', { name: 'Move to today' }))
    const proposal = await screen.findByRole('region', { name: 'Proposed changes' })
    expect(within(proposal).getByRole('checkbox', { name: /^Soup: .*2020.*2020 → / })).toBeTruthy()
    expect(within(proposal).getByText(/^Moving with them: Bread: /)).toBeTruthy()
    expect(await notBefore()).toBeUndefined()
    fireEvent.click(within(proposal).getByRole('button', { name: 'Accept' }))
    await vi.waitFor(async () => expect(await notBefore()).toBeTruthy())
    await vi.waitFor(() => expect(screen.queryByRole('button', { name: 'Move to today' })).toBeNull())
    // Undo from anywhere on the page, not only from inside the outline.
    fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true })
    await vi.waitFor(async () => expect(await notBefore()).toBeUndefined())
  })

  it('leaves Ctrl+Z to a field being typed in, and takes it from the graph view', async () => {
    const { s, id } = await lateSoup()
    const count = async () => (await s.plans.load(id))!.tasks.length
    render(<PlanApp services={s} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Graph' }))
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Message' }), { key: 'z', ctrlKey: true })
    fireEvent.keyDown(screen.getByRole('button', { name: 'Timeline' }), { key: 'z', ctrlKey: true })
    await vi.waitFor(async () => expect(await count()).toBe(0))
    expect((await s.plans.history(id)).filter((h) => h.undone)).toHaveLength(1)
  })
})

describe('an empty plan', () => {
  it('offers to describe the project, and the description goes to the chat', async () => {
    const s = await services(new InMemoryAdapter({ scope: 'thread', namespace: `plan-empty-${Math.random()}` }))
    await s.plans.create('Alpha')
    render(<PlanApp services={s} />)
    fireEvent.change(await screen.findByRole('textbox', { name: 'Describe your project' }), { target: { value: 'A kitchen refit.' } })
    fireEvent.click(within(document.querySelector('.plan-start') as HTMLElement).getByRole('button', { name: 'Draft a plan' }))
    expect(await screen.findByText('A kitchen refit.', { selector: 'div' })).toBeTruthy()
    expect(await screen.findByText(/No AI key is set/)).toBeTruthy()
    // Nothing could be drafted, so what was typed is still in its box.
    expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Describe your project' }).value).toBe('A kitchen refit.')
  })

  it('can also be started by hand', async () => {
    const s = await services(new InMemoryAdapter({ scope: 'thread', namespace: `plan-empty-${Math.random()}` }))
    await s.plans.create('Alpha')
    render(<PlanApp services={s} />)
    fireEvent.click(await screen.findByRole('button', { name: 'or add the first task' }))
    expect(await screen.findByLabelText('Title of task 1')).toBeTruthy()
  })
})

describe('filtering and comparing', () => {
  const seeded = async () => {
    const s = await services(new InMemoryAdapter({ scope: 'thread', namespace: `plan-filter-${Math.random()}` }))
    const { id } = await s.plans.create('Move')
    await s.plans.apply(id, [{ op: 'set_calendar', projectStart: '2027-03-01' }, { op: 'add_task', id: 't1', title: 'Permit', duration: 2 }, { op: 'add_task', id: 't2', title: 'Build', duration: 3 }, { op: 'add_link', from: 't1', to: 't2' }], { by: 'person', label: 'seed' })
    await s.plans.saveSnapshot(id, 'First draft')
    await s.plans.apply(id, [{ op: 'update_task', id: 't1', duration: 6 }], { by: 'person', label: 'slip' })
    render(<PlanApp services={s} />)
    await screen.findByRole('list', { name: 'Tasks' })
  }

  it('shows only what matches the words', async () => {
    await seeded()
    fireEvent.change(screen.getByRole('searchbox', { name: 'Filter tasks' }), { target: { value: 'bui' } })
    expect(screen.queryByDisplayValue('Permit')).toBeNull()
    expect(screen.getByDisplayValue('Build')).toBeTruthy()
  })

  it('compares with a saved version, on the outline and the timeline', async () => {
    await seeded()
    fireEvent.click(screen.getByRole('button', { name: 'History' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Compare with First draft' }))
    expect(screen.getByText(/Compared with First draft: ends 4 working days later/)).toBeTruthy()
    expect(screen.getAllByTitle('Against the compared version').map((e) => e.textContent)).toEqual(['+4d', '+4d'])
    fireEvent.click(screen.getByRole('button', { name: 'Timeline' }))
    expect(screen.getByTestId('was-t2')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Fit' }))
    expect(screen.getByRole('button', { name: 'Fit' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'Stop comparing' }))
    expect(screen.queryByTestId('was-t2')).toBeNull()
  })
})

describe('handoffs between apps', () => {
  afterEach(() => { clearHandoff(); window.history.replaceState(null, '', '/') })

  it('asks before adding a task another app handed over', async () => {
    window.history.replaceState(null, '', handoffFragment({ action: 'new_task', title: 'Reply: lease', notes: 'From Email' }))
    const s = await services()
    render(<PlanApp services={s} />)
    const offer = await screen.findByRole('region', { name: 'Task from another app' })
    // The notes have a box of their own that scrolls, reachable by keyboard.
    expect(within(offer).getByLabelText('Notes').getAttribute('tabindex')).toBe('0')
    expect(await s.plans.list()).toEqual([])
    fireEvent.click(within(offer).getByRole('button', { name: 'Add task' }))
    await vi.waitFor(async () => {
      const [ref] = await s.plans.list()
      expect((await s.plans.load(ref!.id))?.tasks).toMatchObject([{ title: 'Reply: lease', notes: 'From Email', origin: 'person' }])
    })
    expect(screen.queryByRole('region', { name: 'Task from another app' })).toBeNull()
  })

  it('adds nothing when the offer is dismissed', async () => {
    window.history.replaceState(null, '', handoffFragment({ action: 'new_task', title: 'Reply: lease' }))
    const s = await services()
    render(<PlanApp services={s} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByRole('region', { name: 'Task from another app' })).toBeNull()
    expect(await s.plans.list()).toEqual([])
  })
})

describe('PlanApp: a plan left with no tasks', () => {
  it('can still be undone and redone, by button and by key', async () => {
    const s = await services()
    const made = await s.plans.create('Alpha')
    await s.plans.apply(made.id, [{ op: 'add_task', id: 't1', title: 'Soup' }], { by: 'person', label: 'seed' })
    await s.plans.apply(made.id, [{ op: 'remove_task', id: 't1' }], { by: 'person', label: 'delete task' })
    render(<PlanApp services={s} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    expect(await screen.findByLabelText('Title of task 1')).toBeTruthy()
    fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true, shiftKey: true })
    expect(await screen.findByText('or add the first task')).toBeTruthy()
    fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true })
    expect(await screen.findByLabelText('Title of task 1')).toBeTruthy()
  })

  it('shows no Undo on a plan nothing was done to', async () => {
    const s = await services()
    await s.plans.create('Alpha')
    render(<PlanApp services={s} />)
    await screen.findByText('or add the first task')
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
  })
})
