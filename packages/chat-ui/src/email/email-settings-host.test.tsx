import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { resolveConfig, FixtureLocalSource, generateSyntheticMailbox } from '@buildaharness/aielia'
import type { ChatMessage, ChatOptions, ILLMClient } from '@buildaharness/runtime'
import { resetKept } from './kept'
import { task as pick } from '../test-menu'

// What is kept outside the screens would otherwise carry from one case into the next.
beforeEach(() => { resetKept() })

const config = resolveConfig({ llmBackend: 'anthropic', apiKey: 'k' }).config
const seen: Array<{ system: string; user: string }> = []
const answer = (messages: ChatMessage[], o?: ChatOptions): string => {
  const system = messages.find((m) => m.role === 'system')?.content ?? ''
  const user = messages.find((m) => m.role === 'user')?.content ?? ''
  seen.push({ system, user })
  o?.onUsage?.({ inputTokens: 1000, outputTokens: 100, costUsd: 0.5 })
  const ids = [...user.matchAll(/^Thread ("(?:[^"\\]|\\.)*")/gm)].map((m) => JSON.parse(m[1]!) as string)
  if (system.includes('label mail folders')) return '{"folders":[]}'
  if (system.includes('You write an email reply')) return JSON.stringify({ body: 'I will pay on Monday.', statesDatePriceOrCommitment: true })
  if (system.includes('list the claims')) return '{"claims":[]}'
  return JSON.stringify({ triage: ids.map((threadId) => ({ threadId, category: 'person', needsReply: true, priority: 'high', urgency: 'soon', reason: 'asks you something' })) })
}
const llm: ILLMClient = {
  async *callChat() { /* unused */ },
  callChatSync: async (m, o) => answer(m, o),
  callChatStructured: async (m, _t, o) => ({ content: answer(m, o) }),
}
import { resetEmailSession } from './session'
vi.mock('./desktop-platform', async (orig) => ({ ...(await orig<typeof import('./desktop-platform')>()), desktopEmailPlatform: async () => ({ llm }) }))

beforeEach(() => { localStorage.clear() })
afterEach(() => { cleanup(); seen.length = 0 })

const stored = (key: string): unknown => { const v = localStorage.getItem(`aielia-email.${key}`); return v ? JSON.parse(v) : undefined }

async function openHost() {
  window.matchMedia = ((q: string) => ({ matches: Number(/min-width: (\d+)px/.exec(q)?.[1] ?? Infinity) <= 1400, media: q, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia
  const { default: EmailHost } = await import('./EmailHost')
  const source = new FixtureLocalSource(generateSyntheticMailbox({ seed: 2, now: new Date().toISOString() }))
  render(<EmailHost config={config} onClose={() => undefined} localKit={{ source }} />)
  await screen.findByText(/These messages are invented/)
}
async function renderHost() {
  const { default: EmailHost } = await import('./EmailHost')
  render(<EmailHost config={config} onClose={() => undefined} localKit={{ source: new FixtureLocalSource(generateSyntheticMailbox({ seed: 2, now: new Date().toISOString() })) }} />)
}
async function openLive(o: { allow?: boolean } = {}) {
  fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Use these accounts' }))
  await screen.findByText(/Apple Mail on this computer\./)
  if (o.allow === false) return
  // Choosing the account is not consent for the AI: nothing has been sent, and reading is switched on with the button.
  expect(seen).toEqual([])
  fireEvent.click(await screen.findByRole('button', { name: 'Let Aielia read this mail' }))
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Let Aielia read this mail' })).toBeNull())
  await screen.findByLabelText('Aielia task')
}
const openSettings = async () => { fireEvent.click(screen.getByRole('button', { name: 'Email settings' })); await screen.findByRole('heading', { name: 'Email settings' }) }
const setCap = (value: string) => { const cap = screen.getByLabelText('Spending cap'); fireEvent.change(cap, { target: { value } }); fireEvent.blur(cap) }

describe('Email host: spending cap', () => {
  it('counts every mail model call in the mail totals, by type', async () => {
    await openHost(); await openLive()
    pick('catchup')
    await waitFor(() => expect(stored('mail:spent-usd')).toBeGreaterThan(0))
    expect(Object.keys(stored('mail:spent-by-type') as object)).toContain('mail_triage')
  })

  it('once the cap is reached no further call reaches the model, and the chat says why', async () => {
    localStorage.setItem('aielia-email.mail:spent-usd', '3')
    localStorage.setItem('aielia-email.mail:permissions', JSON.stringify({ organiseWithoutAsking: false, spendCapUsd: 1 }))
    await openHost(); await openLive()
    pick('catchup')
    expect((await screen.findAllByText(/spending cap of \$1\.00 has been reached/)).length).toBeGreaterThan(0)
    expect(seen).toEqual([])
  })

  it('a cap set on the settings screen is saved and takes effect at once', async () => {
    await openHost(); await openLive()
    localStorage.removeItem('aielia-email.mail:permissions')
    pick('catchup')
    await waitFor(() => expect(stored('mail:spent-usd')).toBeGreaterThan(0))
    await openSettings()
    setCap('0.01')
    await waitFor(() => expect(stored('mail:permissions')).toMatchObject({ spendCapUsd: 0.01 }))
    const before = seen.length
    pick('senders')
    expect((await screen.findAllByText(/spending cap of \$0\.01 has been reached/)).length).toBeGreaterThan(0)
    expect(seen.length).toBe(before)
  })
})

describe('Email host: the settings screen', () => {
  it('is reachable from the sample mailbox, and does not offer what nothing would apply', async () => {
    await openHost()
    await openSettings()
    expect(screen.getByLabelText('Spending cap')).toBeTruthy()
    expect(screen.getByRole('checkbox', { name: /Check the facts/ })).toBeChecked()
    expect(screen.queryByRole('checkbox', { name: /File and label mail/ })).toBeNull()
  })

  it('the read switch stops the model seeing the account, and is remembered', async () => {
    await openHost(); await openLive()
    await openSettings()
    fireEvent.click(screen.getByRole('checkbox', { name: /may read this account/ }))
    await waitFor(() => expect(screen.queryByLabelText('Aielia task')).toBeNull())
    expect(Object.keys(localStorage).some((k) => k.startsWith('aielia-email.email:privacy:local:'))).toBe(true)
    cleanup(); seen.length = 0
    // After a restart the connected account is opened again, not the sample, and it is still not allowed.
    resetEmailSession()
    await renderHost()
    await screen.findByText(/Apple Mail on this computer\./)
    expect(screen.queryByLabelText('Aielia task')).toBeNull()
    // The task menu is not left out without a word: it is there, off, and says what turns it on.
    expect((screen.getByRole('button', { name: 'Ask or do…' }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText(/press “Let Aielia read this mail” above/)).toBeTruthy()
    // Refused, with the way to turn it on beside it.
    fireEvent.change(screen.getByRole('textbox', { name: /Ask/i }), { target: { value: 'what is new?' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(await screen.findByText(/not allowed to read this account/)).toBeTruthy()
    expect(screen.getAllByRole('button', { name: 'Let Aielia read this mail' }).length).toBe(2)
    expect(seen).toEqual([])
  })

  it('an excluded folder is applied to the next task', async () => {
    await openHost(); await openLive()
    await openSettings()
    const folders = screen.getByLabelText(/Excluded folders for/)
    fireEvent.change(folders, { target: { value: 'Inbox' } }); fireEvent.blur(folders)
    await waitFor(() => expect(JSON.stringify(Object.entries(localStorage))).toContain('Inbox'))
    await screen.findByLabelText('Aielia task')
    seen.length = 0
    pick('catchup')
    await screen.findByText(/What needs a response/)
    await new Promise((r) => setTimeout(r, 50))
    expect(seen.filter((s) => s.system.startsWith('You triage'))).toEqual([])
  })

  it('the review window is saved and the mail is read again for it', async () => {
    await openHost(); await openLive()
    await openSettings()
    fireEvent.change(screen.getByLabelText(/Review window for/), { target: { value: '7' } })
    await waitFor(() => expect(Object.entries(localStorage).find(([k]) => k.includes('email:review-window:local:'))?.[1]).toBe('7'))
    // The settings row says it is working and then that it is done (a status, not a popup).
    await waitFor(() => expect(document.querySelector('.email-settings__status')?.textContent ?? '').toMatch(/Done\.|Saved\./), { timeout: 4000 })
    // The same is said beside the settings button, so it stays visible when the panel is closed.
    expect(document.querySelector('.write-host__working')?.textContent ?? '').toMatch(/Done:|Saved for/)
    // On a line of its own, not in the header's controls, where it squeezed the search box away (M2).
    expect(document.querySelector('.write__bar .write-host__working')).toBeNull()
  })

  it('a draft is checked for facts by default, and not when switched off', async () => {
    await openHost(); await openLive()
    // Open a message through the catch-up result: a draft needs one.
    pick('catchup')
    await waitFor(() => expect(document.querySelector('.achat__rich button.wb__link')).toBeTruthy())
    fireEvent.click(document.querySelector('.achat__rich button.wb__link') as HTMLButtonElement)
    fireEvent.click(screen.getByLabelText('Aielia task'))
    await screen.findByRole('button', { name: 'Draft a reply to the open message' })
    pick('draft')
    expect(await screen.findByText(/Facts checked against the thread/)).toBeTruthy()
    expect(seen.some((s) => s.system.includes('list the claims'))).toBe(true)
    await openSettings()
    fireEvent.click(screen.getByRole('checkbox', { name: /Check the facts/ }))
    seen.length = 0
    await waitFor(() => expect(screen.getByLabelText('Aielia task')).not.toHaveAttribute('aria-disabled'))
    pick('draft')
    expect(await screen.findByText(/Facts not checked: The facts check is off/)).toBeTruthy()
    expect(seen.some((s) => s.system.includes('list the claims'))).toBe(false)
  })

  it('disconnecting the account forgets it and goes back to the sample', async () => {
    await openHost(); await openLive()
    await openSettings()
    fireEvent.click(screen.getByRole('button', { name: /^Disconnect / }))
    fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }))
    await screen.findByText(/These messages are invented/)
    expect(screen.queryByRole('group', { name: /^Account / })).toBeNull()
    expect(stored('email.local-accounts')).toEqual([])
  })

  it('delete all data removes everything Email stored', async () => {
    await openHost(); await openLive()
    pick('catchup')
    await waitFor(() => expect(stored('mail:spent-usd')).toBeGreaterThan(0))
    await waitFor(() => expect((stored('mail:activity') as Array<{ kind: string; outcome: string }>).map((r) => `${r.kind} ${r.outcome}`)).toEqual(['mail:folders done', 'mail:triage done']))
    await openSettings()
    await waitFor(() => expect(screen.getByLabelText('Your use of Email').textContent).toContain('Catching up: 1 run'))
    setCap('50')
    fireEvent.click(screen.getByRole('button', { name: 'Delete all data' }))
    fireEvent.click(screen.getByRole('button', { name: 'Delete everything' }))
    await screen.findByText(/All Email data on this device was deleted/)
    await screen.findByText(/These messages are invented/)
    expect(screen.queryByText(/Catching up: 1 run/)).toBeNull()
    const left = Object.keys(localStorage).filter((k) => k.startsWith('aielia-email.') && k !== 'aielia-email.email.accounts.v1')
    expect(left).toEqual([])
    expect(stored('email.accounts.v1') ?? []).toEqual([])
  })
})
