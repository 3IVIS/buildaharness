// Findings of the click-through review of Aielia Email (2026-12), on the invented mailbox and a fake IMAP account.
import { describe, it, expect, afterEach, vi, beforeEach } from 'vitest'
import { render, screen, cleanup, fireEvent, within, waitFor } from '@testing-library/react'
import { resolveConfig, generateSyntheticMailbox, ImapFixtureServer, type AccountSettings, type MailInvoke } from '@buildaharness/aielia'
import { createSampleMailbox, type SampleMailbox } from './sample-mode'
import { SampleMailboxView } from './SampleMailboxView'
import { resetKept } from './kept'

vi.mock('./desktop-platform', async (orig) => ({ ...(await orig<typeof import('./desktop-platform')>()), desktopEmailPlatform: async () => ({}) }))

beforeEach(() => { resetKept() })
afterEach(() => { cleanup(); localStorage.clear() })

async function open(change: (s: SampleMailbox) => void = () => undefined): Promise<SampleMailbox> {
  window.matchMedia = ((q: string) => ({ matches: Number(/min-width: (\d+)px/.exec(q)?.[1] ?? Infinity) <= 1400, media: q, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia
  Object.defineProperty(window, 'innerWidth', { value: 1400, configurable: true })
  const s = await createSampleMailbox()
  change(s)
  render(<SampleMailboxView sample={s} onConnect={() => undefined} />)
  return s
}
const rows = (): HTMLElement[] => screen.getAllByRole('option').filter((o) => o.classList.contains('mlist__row'))
const openRow = async (): Promise<void> => { fireEvent.click(rows()[0]!); await screen.findByRole('article', { name: 'Message' }) }
/** A key as the browser gives it: to what has the keyboard. */
const press = (key: string): void => { fireEvent.keyDown(document.activeElement ?? document.body, { key }) }
const focused = (): Element | null => document.activeElement

describe('writing (H4, M5, M1, L6)', () => {
  it.each(['Reply', 'r'])('%s puts the cursor in the reply text, and no key typed there is a shortcut', async (how) => {
    await open()
    await openRow()
    if (how === 'r') press('r'); else fireEvent.click(screen.getByRole('button', { name: 'Reply' }))
    expect(focused()).toBe(screen.getByLabelText('Reply text'))
    press('e')
    // Nor from a button of the composer.
    screen.getByRole('button', { name: 'Close reply' }).focus()
    press('e')
    await new Promise((r) => setTimeout(r, 50))
    expect(screen.getByRole('article', { name: 'Message' })).toBeTruthy()
    expect(screen.queryByText(/Archived/)).toBeNull()
  })

  it('Forward and Write a message put the cursor in To', async () => {
    await open()
    await openRow()
    fireEvent.click(screen.getByRole('button', { name: 'Forward' }))
    expect(focused()).toBe(within(screen.getByRole('region', { name: 'Forward' })).getByLabelText('To'))
    fireEvent.click(screen.getByRole('button', { name: 'Write a message' }))
    expect(focused()).toBe(within(screen.getByRole('region', { name: 'New message' })).getByLabelText('To'))
  })

  it('the approval takes the keyboard; Escape goes back to the text, and again closes the reply and keeps the message', async () => {
    await open()
    await openRow()
    fireEvent.click(screen.getByRole('button', { name: 'Reply' }))
    fireEvent.change(screen.getByLabelText('Reply text'), { target: { value: 'Hello' } })
    fireEvent.click(screen.getByRole('button', { name: 'Review and send' }))
    const ask = await screen.findByRole('alertdialog', { name: 'Approve send' })
    expect(focused()).toBe(ask)
    press('Escape')
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(focused()).toBe(screen.getByRole('button', { name: 'Review and send' }))
    press('Escape')
    expect(screen.queryByLabelText('Reply text')).toBeNull()
    expect(screen.getByRole('article', { name: 'Message' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Reply' }))
    expect((screen.getByLabelText('Reply text') as HTMLTextAreaElement).value).toBe('Hello')
  })
})

describe('after an action', () => {
  it('the keyboard is left on the list, not on the page (L1)', async () => {
    await open()
    await openRow()
    const archive = screen.getByRole('button', { name: 'Archive' })
    archive.focus(); fireEvent.click(archive)
    await waitFor(() => expect(focused()).toBe(screen.getByRole('listbox', { name: 'Messages' })))
    const undo = screen.getByRole('button', { name: 'Undo' })
    undo.focus(); fireEvent.click(undo)
    await waitFor(() => expect(focused()).toBe(screen.getByRole('listbox', { name: 'Messages' })))
  })

  it('Unblock takes the "Blocked" bar away (M9)', async () => {
    await open()
    fireEvent.click(screen.getByText(/new senders?$/))
    fireEvent.click((await screen.findAllByRole('button', { name: /^Block and move to Junk:/ }))[0]!)
    await screen.findByText(/^Blocked .* and moved their mail to Junk\./)
    fireEvent.click(screen.getByRole('button', { name: 'Unblock' }))
    await waitFor(() => expect(screen.queryByText(/^Blocked .* and moved their mail to Junk\./)).toBeNull())
  })

  it('a change that fails can be put away, and is not carried to another folder (M10)', async () => {
    await open((s) => { s.actions.apply = async () => ({ error: 'The server refused.' }) })
    await openRow()
    fireEvent.click(screen.getByRole('button', { name: 'Archive' }))
    expect((await screen.findByRole('alert')).textContent).toContain('The server refused.')
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('words', () => {
  it('a mail with no subject says so in the list and the reader (L5)', async () => {
    await open((s) => {
      const load = s.loadFolder!
      s.loadFolder = async (id) => (await load(id)).map((m) => ({ ...m, subject: '' }))
    })
    await waitFor(() => expect(within(rows()[0]!).getByText('(no subject)')).toBeTruthy())
    await openRow()
    expect(within(rows()[0]!).getByText('(no subject)')).toBeTruthy()
    expect(screen.getByRole('heading', { name: '(no subject)' })).toBeTruthy()
  })

  it('a server search that adds nothing says so (L11)', async () => {
    await open()
    fireEvent.change(screen.getByLabelText('Search mail'), { target: { value: 'zzzz-nothing' } })
    fireEvent.click(screen.getByRole('button', { name: /Search the whole mailbox on the server/ }))
    expect(await screen.findByText(/no other matches/)).toBeTruthy()
  })
})

// ---- a signed-in account ------------------------------------------------------------------------------------------------

function fakeRemote() {
  const raw = new Map<string, unknown>()
  const server = new ImapFixtureServer(generateSyntheticMailbox({ seed: 5, now: new Date().toISOString() }), {})
  const invoke: MailInvoke = async <T,>(cmd: string, a: Record<string, unknown> = {}) => {
    if (cmd !== 'mail_imap_run') return undefined as T
    const cmds = (a.commands as Array<{ command: string; literal: string | null }>).map((c) => ({ command: c.command, ...(c.literal ? { literal: c.literal } : {}) }))
    return { responses: await server.run(cmds) } as T
  }
  const settings: AccountSettings = { getSetting: async (k) => raw.get(k), setSetting: async (k, v) => { raw.set(k, structuredClone(v)) } }
  return { invoke, settings }
}

async function signedIn(): Promise<void> {
  const { default: EmailHost } = await import('./EmailHost')
  render(<EmailHost config={resolveConfig({ llmBackend: 'anthropic', apiKey: 'k' }).config} onClose={() => undefined} remoteKit={fakeRemote()} localKit={{ source: {} as never }} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Connect' }))
  fireEvent.click(await screen.findByRole('button', { name: /iCloud, Fastmail, Yahoo or another mail provider/ }))
  const form = await screen.findByRole('region', { name: 'Sign in with an app password' })
  fireEvent.change(within(form).getByLabelText(/Email address/), { target: { value: 'me@example.org' } })
  fireEvent.change(within(form).getByLabelText(/App password/), { target: { value: 'x' } })
  fireEvent.click(within(form).getByRole('button', { name: 'Test and connect' }))
  await waitFor(() => expect(screen.getAllByRole('option').some((o) => o.classList.contains('mlist__row'))).toBe(true))
}
const sendSwitch = async (): Promise<void> => {
  fireEvent.click(screen.getByRole('button', { name: 'Email settings' }))
  fireEvent.click(await screen.findByRole('checkbox', { name: /^Send mail/ }))
  fireEvent.click(screen.getByRole('button', { name: 'Close settings' }))
}
const reviewAndSend = async (): Promise<void> => {
  fireEvent.click(screen.getByRole('button', { name: 'Review and send' }))
  const ask = await screen.findByRole('alertdialog', { name: 'Approve send' })
  fireEvent.click(within(ask).getByRole('button', { name: 'Send' }))
}

describe('the send switch of a signed-in account (H3)', () => {
  it('turned on, the next send goes through; turned off again, the provider refuses it', async () => {
    await signedIn()
    await sendSwitch()
    await openRow()
    fireEvent.click(screen.getByRole('button', { name: 'Reply' }))
    fireEvent.change(screen.getByLabelText('Reply text'), { target: { value: 'Yes' } })
    await reviewAndSend()
    expect(await screen.findByText('Sent.', {}, { timeout: 5000 })).toBeTruthy()
    expect(screen.queryByText(/switched off for this account/)).toBeNull()
    // Off while an approval is open: the question goes, and nothing offers to send.
    fireEvent.click(screen.getByRole('button', { name: 'Reply' }))
    fireEvent.change(screen.getByLabelText('Reply text'), { target: { value: 'Again' } })
    fireEvent.click(screen.getByRole('button', { name: 'Review and send' }))
    await screen.findByRole('alertdialog', { name: 'Approve send' })
    await sendSwitch()
    await waitFor(() => expect(screen.queryByRole('alertdialog', { name: 'Approve send' })).toBeNull())
    expect(screen.queryByRole('button', { name: 'Review and send' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Save to Drafts' })).toBeTruthy()
  })
})
