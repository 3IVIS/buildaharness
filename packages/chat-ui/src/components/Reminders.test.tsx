import { vi, describe, expect, it } from 'vitest'
import { render, screen, waitFor, act } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { InMemoryAdapter, InMemoryReminderStore } from '@buildaharness/runtime'
import { useReminders } from './Reminders'

const store = new InMemoryReminderStore(new InMemoryAdapter({ scope: 'thread', namespace: 'reminder-bar' }))
let refresh: () => Promise<void>
function Bar(): React.JSX.Element {
  const reminders = useReminders(() => store)
  refresh = reminders.refresh
  return <>{reminders.bar}</>
}

describe('the reminder bar', () => {
  it('announces one just set with Undo, and shows a due one until it is marked done', async () => {
    const user = userEvent.setup()
    await store.create('pay the rent', new Date(Date.now() - 1000).toISOString())
    render(<Bar />)
    await act(() => refresh())
    await screen.findByText(/Reminder: pay the rent/)
    await user.click(screen.getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(screen.queryByText(/pay the rent/)).toBeNull())

    await store.create('call the dentist', new Date(Date.now() + 3_600_000).toISOString())
    await act(() => refresh())
    await screen.findByText(/Reminder set for .*call the dentist/)
    await user.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(screen.queryByText(/call the dentist/)).toBeNull())
    expect((await store.list()).map((r) => r.rawText)).toEqual(['pay the rent'])
  })
  it('drops the "Reminder set" line of a reminder that was removed elsewhere', async () => {
    render(<Bar />)
    await act(() => refresh())
    const made = await store.create('water the plants', new Date(Date.now() + 3_600_000).toISOString())
    await act(() => refresh())
    await screen.findByText(/Reminder set for .*water the plants/)
    await store.remove(made.id)
    await act(() => refresh())
    await waitFor(() => expect(screen.queryByText(/water the plants/)).toBeNull())
  })
})

describe('a reminder that fell due after it was set on screen', () => {
  it('does not come back as "Reminder set for …" once it is marked done', async () => {
    const user = userEvent.setup()
    const kept = new InMemoryReminderStore(new InMemoryAdapter({ scope: 'thread', namespace: 'reminder-done' }))
    let again: () => Promise<void>
    function Page(): React.JSX.Element {
      const reminders = useReminders(() => kept)
      again = reminders.refresh
      return <>{reminders.bar}</>
    }
    render(<Page />)
    await act(() => again())
    await kept.create('feed the cat', new Date(Date.now() + 30).toISOString())
    await act(() => again())
    await screen.findByText(/Reminder set for .*feed the cat/)
    await new Promise((resolve) => setTimeout(resolve, 60))
    await act(() => again())
    await user.click(await screen.findByRole('button', { name: 'Done' }))
    await waitFor(() => expect(screen.queryByText(/feed the cat/)).toBeNull())
  })
})

describe('making a reminder into a routine', () => {
  it('offers the repeats on a dated reminder, says what happened, and takes the reminder away when the routine replaced it', async () => {
    const user = userEvent.setup()
    const kept = new InMemoryReminderStore(new InMemoryAdapter({ scope: 'thread', namespace: 'reminder-routine' }))
    await kept.create('stretch', new Date(Date.now() - 1000).toISOString())
    const asked: string[] = []
    let again: () => Promise<void>
    function WithRoutines(): React.JSX.Element {
      const reminders = useReminders(() => kept, async (r, repeat) => { asked.push(`${r.rawText} ${repeat}`); return { said: 'Now a weekly routine.', replaced: true } })
      again = reminders.refresh
      return <>{reminders.bar}</>
    }
    render(<WithRoutines />)
    await act(() => again())
    await user.click(await screen.findByLabelText('Make it a routine'))
    await user.click(screen.getByRole('button', { name: 'Every week' }))
    await screen.findByText('Now a weekly routine.')
    await waitFor(async () => expect(await kept.list()).toEqual([]))
    expect(asked).toEqual(['stretch weekly'])
  })
})

describe('a reminder that stays after becoming a routine', () => {
  it('is not offered "Repeat…" again, at once or after a reload', async () => {
    const user = userEvent.setup()
    const kept = new InMemoryReminderStore(new InMemoryAdapter({ scope: 'thread', namespace: 'reminder-once' }))
    await kept.create('drink water', new Date(Date.now() - 1000).toISOString())
    const made = new Set<string>()
    let again: () => Promise<void>
    function Web(): React.JSX.Element {
      const reminders = useReminders(() => kept, async (r) => { made.add(r.id); return { said: 'Saved to Routines.', replaced: false } }, async (id) => made.has(id))
      again = reminders.refresh
      return <>{reminders.bar}</>
    }
    const first = render(<Web />)
    await act(() => again())
    await user.click(await screen.findByLabelText('Make it a routine'))
    await user.click(screen.getByRole('button', { name: 'Every day' }))
    await screen.findByText('Saved to Routines.')
    expect(screen.queryByLabelText('Make it a routine')).toBeNull()
    first.unmount()
    render(<Web />)
    await act(() => again())
    await screen.findByText(/Reminder: drink water/)
    expect(screen.queryByLabelText('Make it a routine')).toBeNull()
  })
})

// A closed <select> takes a new value on an arrow key, and picking one made the routine at once.
describe('"Repeat…" from the keyboard', () => {
  it('makes no routine while the arrows move through it', async () => {
    const user = userEvent.setup()
    const kept = new InMemoryReminderStore(new InMemoryAdapter({ scope: 'thread', namespace: 'reminder-arrows' }))
    await kept.create('walk', new Date(Date.now() - 1000).toISOString())
    const asked = vi.fn()
    let again: () => Promise<void>
    function Web(): React.JSX.Element {
      const reminders = useReminders(() => kept, async (_r, repeat) => { asked(repeat); return { said: 'Saved.', replaced: false } })
      again = reminders.refresh
      return <>{reminders.bar}</>
    }
    render(<Web />)
    await act(() => again())
    const opener = await screen.findByLabelText('Make it a routine')
    opener.focus()
    await user.keyboard('{ArrowDown}{ArrowDown}{ArrowUp}')
    expect(document.querySelector('select')).toBeNull()
    expect(asked).not.toHaveBeenCalled()
  })
})

describe('a reminder the store refuses to change', () => {
  it('says so and keeps the reminder', async () => {
    const user = userEvent.setup()
    const kept = new InMemoryReminderStore(new InMemoryAdapter({ scope: 'thread', namespace: 'reminder-full' }))
    await kept.create('lock the door', new Date(Date.now() - 1000).toISOString())
    vi.spyOn(kept, 'markDone').mockRejectedValue(new DOMException('full', 'QuotaExceededError'))
    let again: () => Promise<void>
    function Page(): React.JSX.Element {
      const reminders = useReminders(() => kept)
      again = reminders.refresh
      return <>{reminders.bar}</>
    }
    render(<Page />)
    await act(() => again())
    await user.click(await screen.findByRole('button', { name: 'Done' }))
    await screen.findByText(/could not be changed/)
    expect(screen.getByText(/Reminder: lock the door/)).toBeTruthy()
  })
})
