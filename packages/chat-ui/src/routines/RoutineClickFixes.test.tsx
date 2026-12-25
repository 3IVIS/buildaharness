import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createRoutine } from '@buildaharness/aielia'
import { InMemoryAdapter, type ILLMClient } from '@buildaharness/runtime'
import { createTransportProvider, MAYBE_SENT_WARNING } from '@buildaharness/runtime/mail'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { showsOwn } from './first-open'
import { plainReason } from './reasons'
import { RoutinesApp } from './RoutinesApp'
import { createRoutinesServices, type RoutinesServices } from './routines-services'

afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.localStorage.clear() })

const later = () => new Promise((r) => setTimeout(r, 2))
/** Storage that answers later, as files and IndexedDB do. */
class SlowAdapter extends InMemoryAdapter {
  override async get(key: string) { await later(); return super.get(key) }
  override async search(query: string, topK?: number) { await later(); return super.search(query, topK) }
}

const note = (title = 'Note') => ({ id: 's1', order: 0, title, type: 'save_note' as const, noteTitle: 'Water', inputs: [] })

async function make(names: string[] = ['Alpha', 'Zulu'], adapter = () => new InMemoryAdapter()) {
  const services = createRoutinesServices({ routines: adapter(), runs: adapter() }, { canSend: true, steps: { saveNote: async () => {}, mailSend: { provider: createTransportProvider(async () => ({ ok: true }) as never) } } })
  for (const name of names) await services.store.update(name, () => ({ ...createRoutine({ id: name, name }), steps: [note()] }))
  return services
}
const button = (name: string | RegExp) => screen.getByRole('button', { name })
const click = (name: string | RegExp) => fireEvent.click(button(name))
const heading = (name: string) => screen.findByRole('heading', { name })
const row = (name: string) => within(screen.getByRole('list', { name: 'Routines' })).getByRole('button', { name })
const focused = () => document.activeElement as HTMLElement
const settled = () => new Promise((r) => setTimeout(r, 40))
async function show(services: RoutinesServices, first = 'Alpha') {
  render(<RoutinesApp desktop services={services} />)
  await heading(first)
}

describe('click-through findings', () => {
  it('opens the routine just made or imported, not the first of the list', async () => {
    const services = await make(['Alpha', 'Zulu'], () => new SlowAdapter())
    await show(services)
    fireEvent.click(await waitFor(() => row('Zulu')))
    await heading('Zulu')
    const add = () => fireEvent.click(screen.getAllByRole('button', { name: 'New routine' })[0]!)
    add()
    await heading('New routine')
    add()
    await heading('New routine 2')
    add()
    await heading('New routine 3')
    await settled()
    expect(screen.getByRole('heading', { name: 'New routine 3' })).toBeTruthy()

    const file = await services.store.exportItems(['Zulu'])
    fireEvent.change(screen.getByLabelText('Import routines'), { target: { files: [{ text: async () => file }] } })
    await heading('Zulu 2')
    await settled()
    expect(screen.getByRole('heading', { name: 'Zulu 2' })).toBeTruthy()
    expect(row('Zulu 2').getAttribute('aria-current')).toBe('true')
    expect(screen.getByRole('status').textContent).toMatch(/Imported 1/)
  })

  it('opens the routine that was left', async () => {
    const services = await make()
    await show(services)
    fireEvent.click(row('Zulu'))
    await heading('Zulu')
    cleanup()
    await show(services, 'Zulu')
  })

  it('keeps a refused step open, says why, and drops the message when it is left', async () => {
    const services = await make(['Alpha'])
    await services.store.update('Alpha', (r) => r && { ...r, steps: [{ id: 's1', order: 0, title: 'Search', type: 'web_search', query: 'seeds' }] })
    await show(services)
    fireEvent.click(within(screen.getByRole('list', { name: 'Steps' })).getByRole('button', { name: /Search/ }))
    fireEvent.change(screen.getByLabelText(/^Results/), { target: { value: '99' } })
    click('Save step')
    expect((await screen.findByRole('alert')).textContent).toBe('Not changed: the number of results can be at most 20')
    expect((await screen.findByLabelText(/^Results/) as HTMLInputElement).value).toBe('99')
    click('Cancel')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('drops a schedule refusal on Cancel, and puts the keyboard in the form that opens', async () => {
    await show(await make())
    click('Schedule and limits')
    expect(focused()).toBe(screen.getByLabelText('Runs'))
    fireEvent.change(screen.getByLabelText('Runs'), { target: { value: 'daily' } })
    fireEvent.change(screen.getByLabelText('Time zone'), { target: { value: 'Mars/Base' } })
    click('Save schedule')
    expect((await screen.findByRole('alert')).textContent).toBe('Not changed: the schedule cannot be used: there is no time zone with that name')
    click('Cancel')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('drops a message when another routine is opened', async () => {
    await show(await make())
    fireEvent.change(screen.getByLabelText('Import routines'), { target: { files: [{ text: async () => 'no' }] } })
    await screen.findByText(/Refused/)
    fireEvent.click(row('Zulu'))
    expect(screen.queryByText(/Refused/)).toBeNull()
  })

  it('says Running only on the routine that runs, and leaves another one at its steps', async () => {
    const made = await make()
    let end!: () => void
    const services: RoutinesServices = { ...made, runNow: () => new Promise<void>((r) => { end = r }) }
    await show(services)
    click('Run now')
    await screen.findByText('Running…')
    fireEvent.click(row('Zulu'))
    await heading('Zulu')
    expect(screen.queryByText('Running…')).toBeNull()
    expect((button('Run now') as HTMLButtonElement).disabled).toBe(false)
    end()
    await settled()
    expect(button('Steps').getAttribute('aria-pressed')).toBe('true')
  })

  it('keeps the list beside the routine when a run is explained', async () => {
    const services = await make()
    await services.runNow('Alpha', 'person')
    await show(services)
    click('Runs')
    fireEvent.click(screen.getByRole('button', { name: 'Explain this run', hidden: true }))
    await settled()
    expect(screen.getByRole('list', { name: 'Routines' })).toBeTruthy()
  })

  it('gives the keyboard to the run just made, and to what stays after a delete', async () => {
    await show(await make())
    const run = button('Run now')
    ;(run.closest('details') as HTMLDetailsElement).open = true
    run.focus()
    fireEvent.click(run)
    await waitFor(() => expect(focused().tagName).toBe('SUMMARY'))
    await waitFor(() => expect(focused().textContent).toMatch(/Done|Note saved/))
    click('Delete')
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete' }))
    await heading('Zulu')
    await waitFor(() => expect(focused().getAttribute('aria-label')).toBe('Routine name'))
  })

  it('gives the keyboard back to the menu after a refused run', async () => {
    const made = await make()
    await show({ ...made, runNow: async () => { throw new Error('the last run has not finished') } })
    const run = button('Run now')
    run.focus()
    fireEvent.click(run)
    await screen.findByText('the last run has not finished')
    await waitFor(() => expect(focused().getAttribute('aria-label')).toBe('Actions for Alpha'))
  })

  it('closes the kinds of step on Escape and on a press elsewhere', async () => {
    await show(await make())
    const add = button('+ Add step')
    add.focus()
    fireEvent.click(add)
    fireEvent.keyDown(add, { key: 'Escape' })
    expect(screen.queryByRole('list', { name: 'Kinds of step' })).toBeNull()
    fireEvent.click(add)
    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('list', { name: 'Kinds of step' })).toBeNull()
  })

  it('shows one preview sentence with the new name, and gives the keyboard back after Discard', async () => {
    const made = await make()
    const llm = {
      callChatStructured: async (messages: { content: string }[]) =>
        messages[0].content.includes('decide what it asks for')
          ? { content: JSON.stringify({ intent: 'suggest' }) }
          : { content: JSON.stringify({ operations: [{ op: 'update_routine', name: 'Desk watch' }], ask: '', reply: '' }) },
    } as unknown as ILLMClient
    await show({ ...made, chat: () => ({ llm, model: 'm', suggestions: [], setModel: () => undefined, assistant: async () => { throw new Error('not used') } }) })
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'call it Desk watch' } })
    click('Send')
    await screen.findByRole('button', { name: 'Accept' })
    // the buttons wait while the reply is still being put into the chat
    await waitFor(() => expect((button('Discard') as HTMLButtonElement).disabled).toBe(false))
    expect(screen.getAllByText(/Would change the name to “Desk watch”/)).toHaveLength(1)
    button('Discard').focus()
    click('Discard')
    await waitFor(() => expect(focused()).toBe(screen.getByLabelText('Message')))
  })

  it('leads from a waiting run to the approval', async () => {
    const services = await make(['Alpha'])
    await services.store.update('Alpha', (r) => r && { ...r, steps: [note()] })
    await services.store.saveRun({ formatVersion: 1, id: 'run1', routineId: 'Alpha', revision: 0, trigger: 'person', state: 'waiting_for_approval', startedAt: Date.now(), steps: [] })
    await show(services)
    click('Runs')
    fireEvent.click(screen.getByRole('button', { name: 'Review and approve', hidden: true }))
    expect(await screen.findByRole('button', { name: 'Discard' })).toBeTruthy()
  })

  it('words a broken-off send without speaking of approving again', () => {
    const routine = createRoutine({ id: 'r', name: 'R' })
    const why = plainReason(routine, { steps: [] } as never, `${MAYBE_SENT_WARNING} (connection reset)`)
    expect(why).toBe('the send broke off (connection reset)')
  })

  it('does not leave a phone on an empty screen with no way back', () => {
    expect(showsOwn({ connected: false, chose: true, kept: 0, phone: true })).toBe(false)
    expect(showsOwn({ connected: false, chose: true, kept: 0, phone: false })).toBe(true)
    expect(showsOwn({ connected: false, chose: true, kept: 1, phone: true })).toBe(true)
  })
})
