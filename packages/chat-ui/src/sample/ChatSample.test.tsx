import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ChatSample } from './ChatSample'
import { chatComesNext, sampleComesFirst } from '../boot/first-screen'
import recording from './chat-sample-recording.json'

const CONFIG = 'buildaharness.personal-assistant.config'
const HOSTED = { VITE_ASSISTANT_REQUIRE_KEY: 'true', VITE_ASSISTANT_PROXY_URL: 'https://proxy.example' }

afterEach(() => { cleanup(); localStorage.clear(); sessionStorage.clear() })

describe('the recorded sample', () => {
  it('asks first, sets the reminders on Approve, and Undo removes one', async () => {
    const user = userEvent.setup()
    const onAddKey = vi.fn()
    render(<ChatSample onAddKey={onAddKey} onClose={() => {}} />)
    expect(screen.getByText(recording.approval.reason)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
    const listed = screen.getAllByRole('listitem').map((li) => li.textContent)
    expect(listed).toEqual(recording.reminders.map((r) => expect.stringContaining(`${r.rawText}, `)))
    expect(listed[0]).toBe('Water the office ferns, Monday at 09:00')
    expect(screen.getByText(/Listed here from the reminders this run set/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Approve' }))
    expect(await screen.findAllByRole('button', { name: 'Undo' })).toHaveLength(recording.reminders.length)
    await user.click(screen.getAllByRole('button', { name: 'Undo' })[0]!)
    expect(await screen.findByText(`Undone. ${recording.reminders.length - 1} reminders are left.`)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Add your key' }))
    expect(onAddKey).toHaveBeenCalled()
    expect(localStorage.length).toBe(0)
  })

  it('sets nothing on Deny, and Start over asks again', async () => {
    const user = userEvent.setup()
    render(<ChatSample onAddKey={() => {}} onClose={() => {}} />)
    await user.click(screen.getByRole('button', { name: 'Deny' }))
    expect(screen.getByText('Denied: no reminder was set.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Start over' }))
    expect(screen.getByRole('button', { name: 'Approve' })).toBeInTheDocument()
  })

  it('opens first only on the hosted build with no key, where the loading screen then has no message box', () => {
    expect(sampleComesFirst(HOSTED)).toBe(true)
    expect(chatComesNext(HOSTED)).toBe(false)
    expect(sampleComesFirst({})).toBe(false)
    localStorage.setItem(CONFIG, JSON.stringify({ llmBackend: 'anthropic', apiKey: 'k' }))
    expect(sampleComesFirst(HOSTED)).toBe(false)
    expect(chatComesNext(HOSTED)).toBe(true)
  })
})
