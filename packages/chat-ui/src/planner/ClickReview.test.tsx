import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react'
import { InMemoryAdapter, type ILLMClient } from '@buildaharness/runtime'
import { resolveConfig, type WorkplanOperation } from '@buildaharness/aielia'
import { PlanApp } from './PlanApp'
import { createPlanServices, type PlanServices } from './plan-services'
import { headline } from './Details'
import { returnToConnection } from '../shared-ui/connection-return'

/** The findings of the Plan click-through review, each as the person met it. What only layout can show is in e2e/planner.spec.ts. */

afterEach(() => {
  cleanup()
  delete (window as { matchMedia?: unknown }).matchMedia
  window.localStorage.clear()
})
beforeEach(() => localStorage.clear())

/** A window of the given width, as far as media queries go. */
function setWidth(px: number): void {
  window.matchMedia = ((q: string) => ({ matches: px >= Number(/min-width: (\d+)/.exec(q)?.[1] ?? Infinity), addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia
}

const SEED: WorkplanOperation[] = [
  { op: 'add_task', id: 't1', title: 'Pack', duration: 2 },
  { op: 'add_task', id: 't2', title: 'Drive', duration: 1 },
  { op: 'add_link', from: 't1', to: 't2' },
]

async function open({ llm, seed = SEED, width }: { llm?: ILLMClient; seed?: WorkplanOperation[]; width?: number } = {}): Promise<{ services: PlanServices; load: () => Promise<NonNullable<Awaited<ReturnType<PlanServices['plans']['load']>>>> }> {
  if (width) setWidth(width)
  const services = await createPlanServices(resolveConfig({}).config, { memory: new InMemoryAdapter({ scope: 'thread', namespace: `plan-click-${Math.random()}` }), hostName: 'browser', ...(llm && { llm }) })
  const { id } = await services.plans.create('Move')
  if (seed.length) await services.plans.apply(id, seed, { by: 'person', label: 'seed' })
  render(<PlanApp services={services} />)
  await screen.findByRole('button', { name: /Plan title/ })
  return { services, load: async () => (await services.plans.load(id))! }
}

const title = (n: string): HTMLTextAreaElement => screen.getByRole('textbox', { name: `Title of task ${n}` })
const tab = (name: string): void => void fireEvent.click(screen.getByRole('button', { name, pressed: false }))
const focused = (): string => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent ?? ''
const escape = (from: Element): void => void fireEvent.keyDown(from, { key: 'Escape' })

/** Fails the draft, or holds it until released. */
function scripted(draft: () => Promise<string>): ILLMClient {
  const answer: ILLMClient['callChatStructured'] = async (messages) => {
    const system = messages.find((m) => m.role === 'system')?.content ?? ''
    if (system.includes('what belongs in its record')) return { content: '{"entries":[]}' }
    return { content: await draft() }
  }
  return { callChatStructured: answer, callChatSync: async (m, o) => (await answer(m, [], o)).content, callChat: () => { throw new Error('not used') } }
}

describe('Plan click-through findings', () => {
  it('F5: on a phone a refused import brings up the pane that says why', async () => {
    await open({ width: 390 })
    fireEvent.click(screen.getByRole('button', { name: 'More' }))
    fireEvent.click(screen.getByRole('button', { name: 'Plans' }))
    fireEvent.change(screen.getByLabelText('Plan file'), { target: { files: [new File(['{bad'], 'x.json')] } })
    expect((await screen.findByRole('alert')).textContent).toContain('Nothing was imported')
    await waitFor(() => expect(screen.getByRole('alert').closest('section.write__pane')!.className).toContain('is-shown'))
  })

  it('F7: a refused number is said in plain words, and a later good one takes the message away', async () => {
    const { load } = await open()
    fireEvent.click(title('1'))
    const box = await screen.findByRole('spinbutton', { name: 'Working days' })
    fireEvent.change(box, { target: { value: '100000' } })
    fireEvent.blur(box)
    expect((await screen.findByRole('alert')).textContent).toBe('Working days must be a whole number from 0 to 36600.')
    const days = screen.getByRole('textbox', { name: 'Working days for 2 Drive' })
    fireEvent.change(days, { target: { value: '4' } })
    fireEvent.blur(days)
    await waitFor(async () => expect((await load()).tasks[1]!.duration).toBe(4))
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  })

  it('F8: menu items that cannot apply are off, and a refused indent names the tasks', async () => {
    await open()
    fireEvent.click(screen.getByLabelText('Actions for 1 Pack'))
    const menu = within(screen.getByLabelText('Actions for 1 Pack').closest('details')!)
    for (const name of ['Move up', 'Indent', 'Outdent']) expect((menu.getByRole('button', { name }) as HTMLButtonElement).disabled).toBe(true)
    expect((menu.getByRole('button', { name: 'Move down' }) as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(screen.getByLabelText('Actions for 2 Drive'))
    // Drive depends on Pack, so it cannot go under it: off in the menu, and the keyboard's indent says why.
    expect((within(screen.getByLabelText('Actions for 2 Drive').closest('details')!).getByRole('button', { name: 'Indent' }) as HTMLButtonElement).disabled).toBe(true)
    title('2').focus()
    fireEvent.keyDown(title('2'), { key: 'Tab' })
    expect((await screen.findByRole('alert')).textContent).toBe('a task cannot depend on a task above or below it: "Drive" depends on "Pack"')
  })

  it('F9: a task added under a filter is shown, and that is said', async () => {
    await open()
    fireEvent.change(screen.getByRole('searchbox', { name: 'Filter tasks' }), { target: { value: 'Drive' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add task' }))
    await waitFor(() => expect(document.activeElement).toBe(title('3')))
    expect((screen.getByRole('searchbox', { name: 'Filter tasks' }) as HTMLInputElement).value).toBe('')
    expect(screen.getByText('The filter was cleared, so the new task shows.')).toBeTruthy()
  })

  it('F10: a dragged row carries nothing a text field would take', async () => {
    await open()
    const types: string[] = []
    fireEvent.dragStart(document.querySelector('.outline__handle')!, { dataTransfer: { setData: (type: string) => types.push(type) } })
    expect(types).toEqual(['application/x-aielia-task'])
  })

  it('F14: the keyboard stays in place after a status choice, Show everything, a Today tick and a removed holiday', async () => {
    await open({ seed: [...SEED, { op: 'set_calendar', holidays: ['2027-01-01', '2027-05-01'] }] })
    fireEvent.click(screen.getByLabelText('Status of 1 Pack: To do'))
    fireEvent.click(within(screen.getByLabelText('Status of 1 Pack: To do').closest('details')!).getByRole('button', { name: 'Doing' }))
    await waitFor(() => expect(focused()).toBe('Status of 1 Pack: Doing'))

    fireEvent.change(screen.getByRole('searchbox', { name: 'Filter tasks' }), { target: { value: 'Pack' } })
    fireEvent.click(screen.getByRole('button', { name: 'Show everything' }))
    expect(focused()).toBe('Filters')

    tab('Today')
    const tick = screen.getAllByRole('checkbox', { name: /^Mark .* done$/ })[0]!
    ;(tick as HTMLElement).focus()
    fireEvent.click(tick)
    await waitFor(() => expect(document.activeElement).not.toBe(document.body))

    tab('Settings')
    const remove = await screen.findByRole('button', { name: 'Remove holiday 2027-01-01' })
    remove.focus()
    fireEvent.click(remove)
    await waitFor(() => expect(focused()).toBe('Remove holiday 2027-05-01'))
  })

  it('F14: deleting a plan leaves the focus on New plan', async () => {
    await open()
    tab('Plans')
    fireEvent.click(screen.getByRole('button', { name: 'Delete Move' }))
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(focused()).toBe('New plan'))
  })

  it('F18, F14: closing details on a phone goes back to the plan', async () => {
    await open({ width: 390 })
    fireEvent.click(title('1'))
    fireEvent.click(screen.getByRole('button', { name: 'Task' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Close details' }))
    await waitFor(() => expect(focused()).toBe('Actions for 1 Pack'))
    expect(screen.queryByText('Choose a task in the plan to see its details.')).toBeNull()
  })

  it('F19: Escape closes the details and the graph’s arrow editor, a press elsewhere the picker', async () => {
    await open()
    fireEvent.click(title('2'))
    fireEvent.click(await screen.findByRole('button', { name: 'Add to Depends on' }))
    expect(screen.getByRole('searchbox', { name: 'Search tasks for Depends on' })).toBeTruthy()
    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('searchbox', { name: 'Search tasks for Depends on' })).toBeNull()
    escape(screen.getByRole('button', { name: 'Close details' }))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Close details' })).toBeNull())

    fireEvent.click(screen.getByRole('button', { name: 'Graph' }))
    const arrow = screen.getByRole('button', { name: /^2 Drive depends on 1 Pack/ })
    fireEvent.click(arrow)
    expect(screen.getByRole('region', { name: 'Dependency' })).toBeTruthy()
    escape(arrow)
    expect(screen.queryByRole('region', { name: 'Dependency' })).toBeNull()
  })

  it('F20: the graph shows no comparison banner', async () => {
    const { services, load } = await open()
    await services.plans.saveSnapshot((await load()).id, 'first')
    tab('History')
    fireEvent.click(await screen.findByRole('button', { name: 'Compare with first' }))
    expect(screen.getByText(/^Compared with first/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Graph' }))
    expect(screen.queryByText(/^Compared with first/)).toBeNull()
  })

  it('F22: the Draft a plan chip leaves the keyboard in the box it filled', async () => {
    await open()
    fireEvent.click(screen.getByRole('button', { name: 'Draft a plan' }))
    await waitFor(() => expect(document.activeElement).toBe(screen.getByPlaceholderText('Message Aielia')))
  })

  it('F23: a draft that failed gives the description back', async () => {
    await open({ seed: [], llm: scripted(async () => { throw new Error('401 Unauthorized') }) })
    const box = (): HTMLTextAreaElement => screen.getByRole('textbox', { name: 'Describe your project' })
    fireEvent.change(box(), { target: { value: 'Move the office in May' } })
    fireEvent.click(within(box().closest('form')!).getByRole('button', { name: 'Draft a plan' }))
    await screen.findByText(/401 Unauthorized/)
    await waitFor(() => expect(box().value).toBe('Move the office in May'))
  })

  it('F13, F21: Stop is acknowledged, and a long job does not speak of an article', async () => {
    const release: (() => void)[] = []
    await open({ llm: scripted(() => new Promise((resolve) => release.push(() => resolve('{}')))) })
    const real = Date.now
    fireEvent.click(screen.getByRole('button', { name: 'Review the plan' }))
    Date.now = () => real() + 30000
    try {
      expect(await screen.findByText('This one takes a while. You can keep working on the plan.', undefined, { timeout: 3000 })).toBeTruthy()
    } finally {
      Date.now = real
    }
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }))
    expect(screen.getByText('Stopping after this step…')).toBeTruthy()
    release.forEach((r) => r())
  })

  it('F17: "Move to today" is offered only when it would move something', async () => {
    const overdue: WorkplanOperation[] = [{ op: 'set_calendar', projectStart: '2020-01-06' }, { op: 'add_task', id: 't1', title: 'Pack', duration: 2, actualStart: '2020-01-06', status: 'doing' }]
    await open({ seed: overdue })
    expect(screen.getByText(/1 overdue/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Move to today' })).toBeNull()
  })

  it('F25: no empty box is left when the chosen task is undone', async () => {
    await open()
    fireEvent.click(screen.getByRole('button', { name: 'Add task' }))
    await waitFor(() => expect(title('3')).toBeTruthy())
    fireEvent.click(title('3'))
    expect(document.querySelector('.plan-dock')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(document.querySelector('.plan-dock')).toBeNull())
  })

  it('F24: with work overdue the headline claims no room to spare', async () => {
    const { load } = await open({ seed: [{ op: 'set_calendar', projectStart: '2026-12-01', deadline: '2026-12-28' }, { op: 'add_task', id: 't1', title: 'Pack', duration: 2 }] })
    expect(headline(await load(), '2026-12-25')).toBe('planned end 2 Dec · deadline 28 Dec · 1 overdue · 1 ready'.replace(/(\d+) Dec/g, (_, d) => new Date(Date.UTC(2026, 11, Number(d))).toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC', ...(new Date().getFullYear() !== 2026 && { year: 'numeric' }) })))
  })

  it('F15: Add key puts the keyboard in the key field', async () => {
    const services = await createPlanServices(resolveConfig({}).config, { memory: new InMemoryAdapter({ scope: 'thread', namespace: `plan-key-${Math.random()}` }), hostName: 'browser' })
    await services.plans.create('Move')
    render(<PlanApp services={services} connection={{ value: { provider: 'openrouter', apiKey: '' }, onSave: () => {} }} />)
    fireEvent.change(await screen.findByPlaceholderText('Message Aielia'), { target: { value: 'Venue is booked' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Add key' }))
    await waitFor(() => expect((document.activeElement as HTMLInputElement).type).toBe('password'))
  })
})

describe('Plan re-check findings', () => {
  it('F7: on a phone a bad Working days value is refused where it was typed', async () => {
    await open({ width: 390 })
    fireEvent.click(title('1'))
    fireEvent.click(screen.getByRole('button', { name: 'Task' }))
    const box = await screen.findByRole('spinbutton', { name: 'Working days' })
    fireEvent.change(box, { target: { value: '100000' } })
    fireEvent.blur(box)
    await waitFor(() => expect(screen.getAllByRole('alert').some((a) => a.closest('section.write__pane.is-shown') && a.textContent === 'Working days must be a whole number from 0 to 36600.')).toBe(true))
  })

  it('Enter in a dependency’s "Why" saves it and keeps the keyboard', async () => {
    const { load } = await open()
    fireEvent.click(title('2'))
    const why = await screen.findByRole('textbox', { name: 'Why, 1 Pack' })
    why.focus()
    fireEvent.change(why, { target: { value: 'boxes first' } })
    fireEvent.keyDown(why, { key: 'Enter' })
    await waitFor(async () => expect((await load()).links[0]!.reason).toBe('boxes first'))
    expect(document.activeElement).toBe(why)
  })

  it('a refused import does not stay through another view', async () => {
    await open()
    tab('Plans')
    fireEvent.change(screen.getByLabelText('Plan file'), { target: { files: [new File(['{bad'], 'x.json')] } })
    await screen.findByText(/Nothing was imported/)
    fireEvent.click(screen.getByRole('button', { name: 'Timeline' }))
    await waitFor(() => expect(screen.queryByText(/Nothing was imported/)).toBeNull())
  })

  it('a screen built anew after the connection was saved opens at the connection again', async () => {
    returnToConnection()
    const services = await createPlanServices(resolveConfig({}).config, { memory: new InMemoryAdapter({ scope: 'thread', namespace: `plan-back-${Math.random()}` }), hostName: 'browser' })
    render(<PlanApp services={services} connection={{ value: { provider: 'openrouter', apiKey: 'sk' }, onSave: () => {} }} />)
    await waitFor(() => expect(document.activeElement?.getAttribute('aria-label')).toBe('Provider'))
  })

  it('F15: Add key focuses the key field once it is there, as a browser draws it', async () => {
    const services = await createPlanServices(resolveConfig({}).config, { memory: new InMemoryAdapter({ scope: 'thread', namespace: `plan-key2-${Math.random()}` }), hostName: 'browser' })
    await services.plans.create('Move')
    render(<PlanApp services={services} connection={{ value: { provider: 'openrouter', apiKey: '' }, onSave: () => {} }} />)
    fireEvent.change(await screen.findByPlaceholderText('Message Aielia'), { target: { value: 'Venue is booked' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    const add = await screen.findByRole('button', { name: 'Add key' })
    // Outside act, React schedules as it does in a browser: the panel is drawn after the click's own timers were queued.
    const flags = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    const was = flags.IS_REACT_ACT_ENVIRONMENT
    flags.IS_REACT_ACT_ENVIRONMENT = false
    try {
      add.click()
      await new Promise((r) => setTimeout(r, 300))
      expect((document.activeElement as HTMLInputElement).type).toBe('password')
    } finally {
      flags.IS_REACT_ACT_ENVIRONMENT = was
    }
  })
})
