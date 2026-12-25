import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react'
import { AppShell } from './AppShell'
import { BatchPreview } from './BatchPreview'
import { ConnectionSpendSettings } from './ConnectionSpendSettings'
import { useChatColumn } from './useChatColumn'
import { DialogProvider } from './dialogs'
import { availableApps } from '../app-switch'

afterEach(cleanup)

function Recipes({ send }: { send: Parameters<typeof useChatColumn>[0]['send'] }): React.JSX.Element {
  const chat = useChatColumn({ send, model: 'm', suggestions: [], onModel: () => undefined })
  return (
    <AppShell app="plan" tabs={[{ id: 'pantry', label: 'Pantry', icon: 'M0 0' }]} panel={() => <p>flour</p>} mainTab={{ label: 'Recipes', icon: 'M0 0' }} chatIcon="M0 0" chat={chat}>
      <p>bread</p>
    </AppShell>
  )
}

describe('AppShell', () => {
  it('shows the main pane and opens a side panel from the rail', () => {
    render(<Recipes send={async () => undefined} />)
    expect(screen.getByText('bread')).toBeTruthy()
    expect(screen.queryByText('flour')).toBeNull()
    expect(screen.queryByRole('separator', { name: 'Side panel width' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Pantry' }))
    expect(screen.getByText('flour')).toBeTruthy()
    expect(screen.getByRole('separator', { name: 'Side panel width' })).toBeTruthy()
  })

  it('closes a side panel on Escape from a box to tick, and keeps it over a field with text, as Write does', () => {
    render(<AppShell app="plan" tabs={[{ id: 'pantry', label: 'Pantry', icon: 'M0 0' }]} panel={() => <><input type="checkbox" aria-label="tick" /><input aria-label="words" defaultValue="rye" /></>} mainTab={{ label: 'Recipes', icon: 'M0 0' }}><p>bread</p></AppShell>)
    fireEvent.click(screen.getByRole('button', { name: 'Pantry' }))
    screen.getByLabelText('words').focus()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.getByRole('main').getAttribute('data-open')).toBe('true')
    screen.getByLabelText('tick').focus()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.getByRole('main').getAttribute('data-open')).toBe('false')
  })

  it('sends a chat message with the mode and shows the reply', async () => {
    const send = vi.fn(async () => ({ text: 'Added rye.' }))
    render(<Recipes send={send} />)
    const chat = within(screen.getByRole('region', { name: 'Chat' }))
    const box = chat.getAllByRole('textbox').find((e) => e.tagName === 'TEXTAREA')!
    fireEvent.change(box, { target: { value: 'add rye' } })
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(await chat.findByText('Added rye.')).toBeTruthy()
    expect(send).toHaveBeenCalledWith('add rye', expect.objectContaining({ mode: 'auto' }))
  })
})

describe('the spending cap', () => {
  it('says that an amount was not understood, and keeps the cap there was', () => {
    const onCap = vi.fn()
    render(<DialogProvider><ConnectionSpendSettings app="plan" capUsd={5} onCap={onCap} /></DialogProvider>)
    const field = screen.getByLabelText('Spending cap')
    fireEvent.change(field, { target: { value: 'ten dollars' } })
    fireEvent.blur(field)
    expect(screen.getByRole('alert').textContent).toContain('the cap was not changed')
    expect(onCap).not.toHaveBeenCalled()
  })
})

describe('BatchPreview', () => {
  const ready = (rows: number, needsConfirmation: boolean) => ({
    status: 'ready' as const,
    revision: 'r',
    changes: { rows: Array.from({ length: rows }, (_, i) => ({ id: `${i}`, before: null, after: 'jam' })), unchanged: [], missing: [], overCeiling: false, needsConfirmation },
  })

  it('applies with the confirmation the change log asked for', () => {
    const onApply = vi.fn()
    render(<BatchPreview preview={ready(2, true)} describe={(r) => `new ${r.after}`} onApply={onApply} onCancel={() => undefined} />)
    fireEvent.click(screen.getByRole('button', { name: 'Apply 2 changes' }))
    expect(onApply).toHaveBeenCalledWith(true)
  })

  it('offers no apply for a refused batch', () => {
    render(<BatchPreview preview={{ status: 'rejected', revision: 'r', reasons: [{ reason: 'no such jar' }] }} describe={() => null} onApply={() => undefined} onCancel={() => undefined} />)
    expect(screen.getByText('no such jar')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Apply/ })).toBeNull()
  })
})

describe('ConnectionSpendSettings', () => {
  it('saves a cap, and keeps the old one when the amount is mistyped', () => {
    const onCap = vi.fn()
    render(<DialogProvider><ConnectionSpendSettings connection={{ provider: 'openrouter', apiKey: '' }} onSaveConnection={() => undefined} app="test" capUsd={5} onCap={onCap} /></DialogProvider>)
    const cap = screen.getByRole('textbox', { name: 'Spending cap' }) as HTMLInputElement
    fireEvent.change(cap, { target: { value: 'ten' } })
    fireEvent.blur(cap)
    expect(onCap).not.toHaveBeenCalled()
    expect(cap.value).toBe('5')
    fireEvent.change(cap, { target: { value: '10' } })
    fireEvent.blur(cap)
    expect(onCap).toHaveBeenCalledWith(10)
  })
})

describe('new screens', () => {
  it('are hidden until a screen or an address exists', () => {
    expect(availableApps('chat', { desktopApp: true })).toEqual(['chat', 'write', 'email', 'plan', 'routines'])
    expect(availableApps('chat', { desktopApp: true, screens: ['routines'] })).toEqual(['chat', 'write', 'email', 'routines'])
    expect(availableApps('chat', { desktopApp: false, env: {} })).toEqual(['chat'])
    expect(availableApps('chat', { desktopApp: false, env: { VITE_APP_URL_ROUTINES: '/routines/' } })).toEqual(['chat', 'routines'])
  })
})
