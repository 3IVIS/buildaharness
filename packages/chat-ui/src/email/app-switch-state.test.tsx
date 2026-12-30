/** Switching to another app takes the Email screen away (App.tsx draws the other one instead). What is on it must be there again. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { resolveConfig, FixtureLocalSource, generateSyntheticMailbox, type AccountSettings, type MailInvoke } from '@buildaharness/aielia'
import type { ILLMClient } from '@buildaharness/runtime'
import { resetKept } from './kept'
import { readDraft } from '../shared-ui/drafts'
import { forgetScreen } from '../shared-ui/forget-screen'
import { OPEN_ACCOUNTS_KEY, resetEmailSession } from './session'

const config = resolveConfig({ llmBackend: 'anthropic', apiKey: 'k' }).config
const llm: ILLMClient = { async *callChat() {}, callChatSync: async () => '{}', callChatStructured: async () => ({ content: '{}' }) }
vi.mock('./desktop-platform', async (orig) => ({ ...(await orig<typeof import('./desktop-platform')>()), desktopEmailPlatform: async () => ({ llm }) }))

beforeEach(() => { localStorage.clear(); resetKept(); resetEmailSession() })
afterEach(() => { cleanup() })

const source = () => new FixtureLocalSource(generateSyntheticMailbox({ seed: 2, now: new Date().toISOString() }))
async function open(props: Record<string, unknown> = {}) {
  const { default: EmailHost } = await import('./EmailHost')
  return render(<EmailHost config={config} onClose={() => undefined} localKit={{ source: source() }} {...props} />)
}
/** Another app, and Email again. */
async function switchAwayAndBack(view: { unmount: () => void }, props: Record<string, unknown> = {}) {
  view.unmount()
  return open(props)
}
const liveNote = () => screen.findByText(/Apple Mail on this computer\./)
async function connect() {
  const view = await open()
  fireEvent.click(await screen.findByRole('button', { name: 'Connect' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Use these accounts' }))
  await liveNote()
  return view
}
const invented = () => screen.queryByText(/These messages are invented/)

describe('Email after switching apps', () => {
  it('shows the connected account again, not the sample', async () => {
    const view = await connect()
    await switchAwayAndBack(view)
    await liveNote()
    expect(invented()).toBeNull()
  })

  it('shows it again after a restart of the app', async () => {
    const view = await connect()
    view.unmount(); resetKept(); resetEmailSession()
    await open()
    await liveNote()
    expect(invented()).toBeNull()
  })

  it('opens the accounts an earlier version had connected, which wrote down no open one', async () => {
    const view = await connect()
    view.unmount(); resetKept(); resetEmailSession()
    localStorage.removeItem(`aielia-email.${OPEN_ACCOUNTS_KEY}`)
    await open()
    await liveNote()
  })

  it('keeps what was typed and not sent, and the open message', async () => {
    const view = await connect()
    fireEvent.change(screen.getByRole('textbox', { name: /Ask/i }), { target: { value: 'half a question' } })
    const row = () => screen.getByRole('listbox').querySelector<HTMLElement>('[role="option"]')!
    await waitFor(() => expect(row()).toBeTruthy())
    fireEvent.click(row())
    const subject = (await screen.findByRole('toolbar', { name: 'Message actions' })).closest('.email__reader')!.querySelector('h2, h3')!.textContent!
    await switchAwayAndBack(view)
    await liveNote()
    expect(screen.getByRole('textbox', { name: /Ask/i })).toHaveValue('half a question')
    await waitFor(() => expect(document.querySelector('.email__reader')!.querySelector('h2, h3')).toHaveTextContent(subject))
  })

  it('a disconnected account is not opened again, and leaves no trace of which was open', async () => {
    const view = await connect()
    fireEvent.click(screen.getByRole('button', { name: 'Email settings' }))
    fireEvent.click(await screen.findByRole('button', { name: /^Disconnect / }))
    fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }))
    await screen.findByText(/These messages are invented/)
    await waitFor(() => expect(localStorage.getItem(`aielia-email.${OPEN_ACCOUNTS_KEY}`)).toBeNull())
    await switchAwayAndBack(view)
    await screen.findByText(/These messages are invented/)
    cleanup(); resetKept(); resetEmailSession()
    await open()
    await screen.findByText(/These messages are invented/)
  })

  it('reopens a signed-in account after a restart with the password the keychain holds', async () => {
    const raw = new Map<string, unknown>([
      ['email.accounts.v1', [{ id: 'imap:acc1', address: 'sam@example.org', displayName: 'sam@example.org', route: 'imap', server: { imapHost: 'imap.example.org', imapPort: 993, smtpHost: 'smtp.example.org', smtpPort: 465, user: 'sam@example.org' }, permissions: { move: false, send: false, delete: false }, aieliaMayRead: false, excludedFolders: [], excludedSenders: [], windowDays: 30 }]],
    ])
    const settings: AccountSettings = { getSetting: async (k) => raw.get(k), setSetting: async (k, v) => { raw.set(k, structuredClone(v)) } }
    const calls: string[] = []
    const invoke = (async (command: string) => { calls.push(command); throw new Error('offline') }) as MailInvoke
    await open({ remoteKit: { invoke, settings } })
    // It cannot be read here (no server): that is said, and the sample is not passed off as the account's mail without a word.
    // It cannot be read here (no server): that is said, and the sample is not passed off as the account's mail without a word.
    expect(await screen.findByText(/could not (read that mail|be opened)/)).toBeTruthy()
    expect(calls.length).toBeGreaterThan(0)
  })

  it('keeps a question typed in the sample mailbox across a page load (the website), and forgets it with the rest', async () => {
    const view = await open()
    await screen.findByText(/These messages are invented/)
    fireEvent.change(screen.getByRole('textbox', { name: /Ask/i }), { target: { value: 'about the sample' } })
    view.unmount(); resetKept(); resetEmailSession()
    await open()
    await screen.findByText(/These messages are invented/)
    expect(screen.getByRole('textbox', { name: /Ask/i })).toHaveValue('about the sample')
    forgetScreen('email')
    expect(readDraft('email:ask')).toBeUndefined()
  })
})
