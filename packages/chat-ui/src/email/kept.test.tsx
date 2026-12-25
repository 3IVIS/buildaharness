// What a person typed, or how an action ended, must not be lost when a screen is drawn again, closed or switched away from.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, within, waitFor, act } from '@testing-library/react'
import type { FilingView } from '@buildaharness/aielia'
import { createSampleMailbox, type SampleMailbox } from './sample-mode'
import { SampleMailboxView } from './SampleMailboxView'
import { SettingsSheet } from './SettingsSheet'
import { MailSettings } from './MailSettings'
import { VoiceSettings } from './VoiceSettings'
import { ImapSignInForm } from './ImapSignInForm'
import { FilingReview } from './FilingReview'
import { privacyChanged, resetKept } from './kept'

beforeEach(() => {
  resetKept(); localStorage.clear()
  window.matchMedia = ((q: string) => ({ matches: Number(/min-width: (\d+)px/.exec(q)?.[1] ?? Infinity) <= 1400, media: q, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia
  Object.defineProperty(window, 'innerWidth', { value: 1400, configurable: true })
})
afterEach(() => { cleanup() })

/** A sample mailbox whose sends wait until the test lets them end. */
async function slow(): Promise<{ s: SampleMailbox; calls: () => number; fail: () => Promise<void>; succeed: () => Promise<void> }> {
  const s = await createSampleMailbox()
  const real = s.provider.send.bind(s.provider)
  const waiting: Array<{ ok: () => void; no: () => void }> = []
  let calls = 0
  s.provider.send = (id: string) => { calls++; return new Promise((res, rej) => { waiting.push({ ok: () => void real(id).then(res, rej), no: () => rej(new Error('SMTP server refused the message')) }) }) }
  const end = async (how: 'ok' | 'no'): Promise<void> => { await waitFor(() => expect(waiting.length).toBeGreaterThan(0)); await act(async () => { waiting.shift()![how](); await new Promise((r) => setTimeout(r, 0)) }) }
  return { s, calls: () => calls, fail: () => end('no'), succeed: () => end('ok') }
}
const show = (s: SampleMailbox): ReturnType<typeof render> => render(<SampleMailboxView sample={s} onConnect={() => undefined} />)
const rows = (): HTMLElement[] => screen.getAllByRole('option').filter((o) => o.classList.contains('mlist__row'))
const value = (label: string | RegExp): string => (screen.getByLabelText(label) as HTMLInputElement).value
const type = (label: string | RegExp, v: string): void => { fireEvent.change(screen.getByLabelText(label), { target: { value: v } }) }
function compose(): void {
  fireEvent.click(screen.getByRole('button', { name: 'Write a message' }))
  type('To', 'sam@example.com'); type('Subject', 'Invoice'); type('Message text', 'Paying Monday.')
}
async function send(): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: 'Review and send' }))
  fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Send' }))
}
const alerts = (): string => screen.queryAllByRole('alert').map((a) => a.textContent).join(' | ')

describe('a message going out', () => {
  it('a failure is reported after another mail was opened, and the message can be opened again', async () => {
    const m = await slow(); show(m.s); compose(); await send()
    fireEvent.click(rows()[0]!)
    await m.fail()
    await waitFor(() => expect(alerts()).toMatch(/Invoice.*may not have been sent.*SMTP server refused/))
    fireEvent.click(screen.getByRole('button', { name: 'Open message' }))
    expect(value('Message text')).toBe('Paying Monday.')
    expect(alerts()).toMatch(/SMTP server refused/)
  })

  it('cannot be sent a second time by opening it again while it is going', async () => {
    const m = await slow(); show(m.s); compose(); await send()
    await waitFor(() => expect(m.calls()).toBe(1))
    fireEvent.click(rows()[0]!)
    fireEvent.click(screen.getByRole('button', { name: 'Write a message' }))
    expect(value('Message text')).toBe('Paying Monday.')
    expect((screen.getByRole('button', { name: 'Review and send' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByLabelText('Message text') as HTMLTextAreaElement).readOnly).toBe(true)
    await m.succeed()
    await waitFor(() => expect(screen.queryByLabelText('Message text')).toBeNull())
    expect(m.calls()).toBe(1)
  })

  it('a failure while the screen was away is reported when it is back, and the next approval warns', async () => {
    const m = await slow(); const first = show(m.s); compose(); await send()
    await waitFor(() => expect(m.calls()).toBe(1))
    first.unmount()
    await m.fail()
    show(m.s)
    await waitFor(() => expect(alerts()).toMatch(/SMTP server refused/))
    expect(value('Message text')).toBe('Paying Monday.')
    fireEvent.click(screen.getByRole('button', { name: 'Review and send' }))
    expect((await screen.findByRole('alertdialog')).textContent).toContain('may already have been sent')
  })

  it('that went while the screen was away is not offered again', async () => {
    const m = await slow(); const first = show(m.s); compose(); await send()
    await waitFor(() => expect(m.calls()).toBe(1))
    first.unmount()
    await m.succeed()
    await act(async () => { await new Promise((r) => setTimeout(r, 50)) })
    show(m.s)
    expect(screen.queryByLabelText('Message text')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Write a message' }))
    expect(value('Message text')).toBe('')
  })

  it('finishing does not close the other message being written by then', async () => {
    const m = await slow(); show(m.s)
    fireEvent.click(rows()[0]!)
    fireEvent.click(screen.getByRole('button', { name: 'Reply' }))
    type('Reply text', 'First one'); await send()
    fireEvent.click(screen.getByRole('button', { name: 'Write a message' }))
    type('Message text', 'Another one')
    await m.succeed()
    await act(async () => { await new Promise((r) => setTimeout(r, 50)) })
    expect(value('Message text')).toBe('Another one')
  })
})

describe('the screen drawn again (the mailbox was read again)', () => {
  it('keeps the message being written, the question being typed and the search', async () => {
    const s = await createSampleMailbox()
    const first = show(s); compose()
    type('Ask Aielia', 'half a question'); type('Search mail', 'invo')
    first.unmount()
    // A mailbox read again is a new object for the same account.
    show(await createSampleMailbox())
    expect(value('Message text')).toBe('Paying Monday.')
    expect(value('Ask Aielia')).toBe('half a question')
    expect(value('Search mail')).toBe('invo')
  })

  it('after what may be read changed, keeps the chat on screen but sends none of it to the AI again', async () => {
    const s = await createSampleMailbox()
    const seen: Array<number | undefined> = []
    s.ask = async (_t, c) => { seen.push(c?.history?.length); return { reply: 'From bank@example.com: your code is 1234.', model: 'm' } }
    const ask = async (q: string): Promise<void> => { type('Ask Aielia', q); fireEvent.keyDown(screen.getByLabelText('Ask Aielia'), { key: 'Enter' }); await waitFor(() => expect(value('Ask Aielia')).toBe('')); await act(async () => undefined) }
    show(s)
    await ask('one'); await ask('two')
    act(() => privacyChanged(`box:${s.provider.account.id}`))
    await ask('three')
    expect(seen).toEqual([0, 2, 0])
    expect(screen.getAllByText(/your code is 1234/).length).toBe(3)
  })

  it('asks before the page is left with an unsent message', async () => {
    show(await createSampleMailbox())
    const leave = (): boolean => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented }
    expect(leave()).toBe(false)
    compose()
    expect(leave()).toBe(true)
  })
})

const account = { id: 'a1', address: 'me@example.com', provider: 'imap', privacy: { aieliaMayRead: true, excludedFolders: [], excludedSenders: [] } }
const permissions = { organiseWithoutAsking: false, spendCapUsd: 2 }
const settings = (over: Partial<Parameters<typeof MailSettings>[0]> = {}): React.JSX.Element => (
  <MailSettings accounts={[account]} permissions={permissions} onPrivacy={() => undefined} onPermissions={() => undefined} onDisconnect={async () => ({ revoke: { where: 'Example', steps: 'Remove the app password.' } }) as never} onDeleteAll={async () => undefined} {...over} />
)

describe('Email settings', () => {
  it('an exclusion typed and closed with Escape is saved', () => {
    const onPrivacy = vi.fn()
    const Host = (): React.JSX.Element | null => <SettingsSheet onClose={() => undefined}>{settings({ onPrivacy })}</SettingsSheet>
    render(<Host />)
    const field = screen.getByLabelText('Excluded senders for me@example.com')
    field.focus(); fireEvent.change(field, { target: { value: '@bank.example' } })
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onPrivacy).toHaveBeenCalledWith('a1', expect.objectContaining({ excludedSenders: ['@bank.example'] }))
  })

  it('a slip in the spending cap does not take the cap off', () => {
    const onPermissions = vi.fn()
    render(settings({ onPermissions }))
    const cap = screen.getByLabelText('Spending cap')
    fireEvent.change(cap, { target: { value: '1,50' } }); fireEvent.blur(cap)
    expect(onPermissions).not.toHaveBeenCalled()
    expect(screen.getByRole('alert').textContent).toContain('not changed')
  })

  it('how a disconnect ended is still there after the sheet was closed while it ran', async () => {
    let done!: () => void
    const onDisconnect = (): Promise<never> => new Promise((r) => { done = () => r({ revoke: { where: 'Example', steps: 'Remove the app password.' } } as never) })
    const first = render(settings({ onDisconnect }))
    fireEvent.click(screen.getByRole('button', { name: 'Disconnect me@example.com' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Disconnect' }))
    await act(async () => undefined)
    first.unmount()
    await act(async () => { done() })
    render(settings({ accounts: [] }))
    expect(screen.getByText('Remove the app password.')).toBeTruthy()
  })

  it('a disconnect that fails is said', async () => {
    render(settings({ onDisconnect: async () => { throw new Error('keychain locked') } }))
    fireEvent.click(screen.getByRole('button', { name: 'Disconnect me@example.com' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Disconnect' }))
    expect((await screen.findByRole('alert')).textContent).toContain('keychain locked')
  })
})

describe('writing style', () => {
  const field = 'How you write, to colleagues'
  it('typed and taken off the screen without leaving the field is kept', async () => {
    const first = render(<VoiceSettings accountId="a1" />)
    await act(async () => undefined)
    type(field, 'Short and warm')
    first.unmount()
    await act(async () => undefined)
    render(<VoiceSettings accountId="a1" />)
    await waitFor(() => expect(value(field)).toBe('Short and warm'))
  })

  it('learning from sent mail leaves what was typed meanwhile', async () => {
    let done!: () => void
    const empty = { voice: '', greeting: '', signoff: '', userSet: [] }
    const onLearn = (): Promise<never> => new Promise((r) => { done = () => r({ status: 'derived', filled: ['colleague.voice', 'colleague.greeting'], profile: { colleague: { ...empty, voice: 'learned voice', greeting: 'Hi' }, customer: empty, stranger: empty } } as never) })
    render(<VoiceSettings accountId="a2" onLearn={onLearn} />)
    await act(async () => undefined)
    fireEvent.click(screen.getByRole('button', { name: 'Learn from my sent mail' }))
    await act(async () => undefined)
    type(field, 'My own words'); fireEvent.blur(screen.getByLabelText(field))
    await act(async () => { done() })
    await waitFor(() => expect(value('Greeting, to colleagues')).toBe('Hi'))
    expect(value(field)).toBe('My own words')
  })
})

describe('sign-in form', () => {
  it('keeps what was typed, but not the password, and keeps a failure that came after it was left', async () => {
    let fail!: () => void
    const onSubmit = (): Promise<void> => new Promise((_r, rej) => { fail = () => rej(new Error('The password was not accepted.')) })
    const first = render(<ImapSignInForm onSubmit={onSubmit} onCancel={() => undefined} />)
    type('Email address', 'me@example.com'); type('App password', 'hunter2')
    fireEvent.click(screen.getByRole('button', { name: 'Test and connect' }))
    first.unmount()
    await act(async () => { fail() })
    render(<ImapSignInForm onSubmit={onSubmit} onCancel={() => undefined} />)
    expect(value('Email address')).toBe('me@example.com')
    expect(value('App password')).toBe('')
    expect(screen.getByRole('alert').textContent).toContain('not accepted')
  })
})

describe('filing suggestions', () => {
  it('a move that ends after the list was taken off the screen is still reported, and is not offered twice', async () => {
    const view = { informative: 1, undecided: 0, needAction: 0, windowDays: 7, threads: 1, failedCalls: 0, undecidedRows: [], destinations: [{ id: 'f1', name: 'Receipts' }], groups: [{ folder: 'Receipts', folderId: 'f1', isNew: false, rows: [{ threadId: 't1', subject: 'Your receipt', sender: 'shop@example.com', reason: 'a receipt' }] }] } as unknown as FilingView
    let done!: () => void
    const move = vi.fn(() => new Promise<never>((r) => { done = () => r({ total: 1, moved: [{ folder: 'Receipts', messages: 1 }], actionIds: ['x'] } as never) }))
    const mover = { move, undo: async () => ({ restored: 1, left: 0 }) as never }
    const first = render(<FilingReview view={view} mover={mover} />)
    fireEvent.click(screen.getByRole('button', { name: /^Review 1 move/ }))
    fireEvent.click(screen.getByRole('button', { name: /^Move 1 email/ }))
    first.unmount()
    render(<FilingReview view={view} mover={mover} />)
    fireEvent.click(screen.getByRole('button', { name: 'Moving…' }))
    await act(async () => { done() })
    expect(screen.getByText('Moved 1 message:')).toBeTruthy()
    expect(move).toHaveBeenCalledTimes(1)
  })
})
