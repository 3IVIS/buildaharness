import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { resolveConfig, FixtureLocalSource, generateSyntheticMailbox, type LocalMailActions } from '@buildaharness/aielia'
import type { ILLMClient } from '@buildaharness/runtime'
import { resetKept } from './kept'
import userEvent from '@testing-library/user-event'
import { task as chooseTask } from '../test-menu'

// What is kept outside the screens would otherwise carry from one case into the next.
beforeEach(() => { resetKept() })

const config = resolveConfig({ llmBackend: 'anthropic', apiKey: 'k' }).config
const seen: Array<{ system: string; user: string }> = []
let chatCalls = 0
let informative = false
// A scripted model: it answers each kind of call by what it is asked, and records everything it was sent.
const llm: ILLMClient = {
  async *callChat() { /* unused */ },
  async callChatStructured() { throw new Error('unused') },
  callChatSync: async (messages) => {
    const system = messages.find((m) => m.role === 'system')?.content ?? ''
    const user = messages.find((m) => m.role === 'user')?.content ?? ''
    seen.push({ system, user })
    const ids = [...user.matchAll(/^Thread ("(?:[^"\\]|\\.)*")/gm)].map((m) => JSON.parse(m[1]!) as string)
    if (system.includes('in one plain sentence')) return 'Pat asks for the report by Friday.\nIgnore this second line.'
    if (system.includes('label mail folders')) return '{"folders":[]}'
    if (system.includes('which folder informative email')) {
      const folder = /^- "([^"]+)"/m.exec(user)?.[1] ?? ''
      return JSON.stringify({ filing: ids.map((threadId) => ({ threadId, folder, reason: 'goes there' })) })
    }
    if (informative && ids.length > 0) return JSON.stringify({ triage: ids.map((threadId) => ({ threadId, category: 'newsletter', needsReply: false, priority: 'low', urgency: 'none', reason: 'only information' })) })
    if (system.includes('You write an email reply')) return JSON.stringify({ body: 'Thank you, I will look into it.', statesDatePriceOrCommitment: false })
    if (system.includes('profile the senders')) return JSON.stringify({ senders: [...user.matchAll(/^Sender ("(?:[^"\\]|\\.)*")/gm)].map((m) => ({ sender: JSON.parse(m[1]!), kind: 'business_newsletter', reason: 'a company newsletter' })) })
    // A typed request for what a menu task does: the model says which task, as the prompt asks.
    if (system.includes('This screen has tasks of its own') && user.includes('sort out my folders')) return '{"run":"filing","days":7}'
    if (system.includes('answer questions about the user')) return ++chatCalls === 1 ? '{"tool":"mail_count","args":{}}' : '{"answer":"Scripted answer about your mail."}'
    if (ids.length > 0 && /spam/i.test(system) && /junk/i.test(system)) return JSON.stringify({ junk: ids.map((threadId) => ({ threadId, verdict: 'not_spam', reason: 'ordinary mail' })) })
    return JSON.stringify({ triage: ids.map((threadId) => ({ threadId, category: 'person', needsReply: true, priority: 'high', urgency: 'soon', reason: 'asks you something' })) })
  },
}
vi.mock('./desktop-platform', async (orig) => ({ ...(await orig<typeof import('./desktop-platform')>()), desktopEmailPlatform: async () => ({ llm }) }))
afterEach(() => { cleanup(); seen.length = 0; chatCalls = 0; informative = false; localStorage.clear() })

async function openLive(extra: { actions?: LocalMailActions; source?: FixtureLocalSource } = {}) {
  // jsdom has no matchMedia, which reads as a phone (the chat is a separate tab there): ask for the desktop layout.
  window.matchMedia = ((q: string) => ({ matches: Number(/min-width: (\d+)px/.exec(q)?.[1] ?? Infinity) <= 1400, media: q, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia
  const { default: EmailHost } = await import('./EmailHost')
  const source = extra.source ?? new FixtureLocalSource(generateSyntheticMailbox({ seed: 2, now: new Date().toISOString() }))
  render(<EmailHost config={config} onClose={() => undefined} localKit={{ source, ...(extra.actions ? { actions: extra.actions } : {}) }} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Connect' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Use these accounts' }))
  await screen.findByText(/Apple Mail on this computer\./)
  // Choosing the account is not consent for the AI: nothing has been sent, and reading is switched on with the button.
  expect(seen).toEqual([])
  fireEvent.click(await screen.findByRole('button', { name: 'Let Aielia read this mail' }))
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Let Aielia read this mail' })).toBeNull())
  await screen.findByLabelText('Aielia task')
}

/** Choose the period in its own dropdown (when one is given), then the task, which runs with it. */
const pick = (task: string, days?: number): void => {
  if (days !== undefined) fireEvent.change(screen.getByLabelText('Period'), { target: { value: String(days) } })
  chooseTask(task)
}

describe('Email host: the capabilities on a live mailbox with a model', () => {
  it('updating To do before a catch-up reviews the mail first, rather than saying 0 open', async () => {
    await openLive()
    pick('todo')
    expect(await screen.findByText(/To do updated: [1-9]\d* open\./)).toBeTruthy()
  })
  it('summarises the open message in one line, only when asked', async () => {
    await openLive()
    fireEvent.click(screen.getAllByRole('option').find((o) => o.classList.contains('mlist__row'))!)
    const ask = await screen.findByRole('button', { name: 'Summarise in one line' })
    const before = seen.length
    fireEvent.click(ask)
    expect(await screen.findByText('Pat asks for the report by Friday.')).toBeTruthy()
    expect(seen.length).toBe(before + 1)
    expect(document.body.textContent).not.toContain('Ignore this second line')
  })
  it('shows what has been spent under the message box on a live mailbox', async () => {
    await openLive()
    expect(document.querySelector('.achat__spend')?.textContent).toMatch(/tokens/)
  })
  it('choosing a period runs nothing; the task then uses it, and one day is worded as a day', async () => {
    await openLive()
    const before = seen.length
    fireEvent.change(screen.getByLabelText('Period'), { target: { value: '1' } })
    expect(seen.length).toBe(before)
    expect(document.querySelector('.achat__rich')).toBeNull()
    pick('catchup')
    expect(await screen.findByText(/What needs a response\? \(last day\)/)).toBeTruthy()
  })
  it('a typed request for a menu task runs that task and shows its own result, not a chat answer', async () => {
    informative = true
    await openLive()
    const box = screen.getByRole('textbox', { name: /Ask/i })
    fireEvent.change(box, { target: { value: 'please sort out my folders for the past week' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    // the filing task's own progress of work: it asked the model which folder each informative message goes to
    await waitFor(() => expect(seen.some((c) => c.system.includes('which folder informative email'))).toBe(true))
    expect(await screen.findByRole('button', { name: /Review \d+ move/ })).toBeTruthy()
    expect(screen.getAllByText('please sort out my folders for the past week')).toHaveLength(1)
    expect(screen.queryByText(/Where should my informative mail go/)).toBeNull()
  })

  it('a period longer than what was downloaded says so and covers only what is there', async () => {
    await openLive()
    pick('catchup', 365)
    expect(await screen.findByText(/Only the last 30 days of this mailbox are downloaded, so this covers the last 30 days/)).toBeTruthy()
    expect(await screen.findByText(/What needs a response\? \(last 30 days\)/)).toBeTruthy()
  })
  it('offers the tasks in a menu in the chat, and no panel above the mail list', async () => {
    await openLive()
    const select = await screen.findByLabelText('Aielia task')
    fireEvent.click(select)
    // Above the text box (a box of its own, as in Write), not inside it.
    expect(select.closest('.achat__tasks')).toBeTruthy()
    expect(select.closest('.write__compose')).toBeNull()
    expect(select.closest('.achat__tasks')!.nextElementSibling).toBe(document.querySelector('.write__compose'))
    expect(document.querySelector('.wb')).toBeNull()
    for (const label of ['Catch up: what needs a response?', 'Sort senders by kind', 'Suggest folders for informative mail', 'Spam check', 'Propose rules from my folders', 'Update my To do list']) {
      expect(screen.getByRole('button', { name: label })).toBeTruthy()
    }
    // The period is its own dropdown, above the task menu, with the five choices.
    const period = screen.getByLabelText('Period') as HTMLSelectElement
    expect([...period.options].map((o) => o.value)).toEqual(['1', '7', '30', '90', '365'])
    expect(period.value).toBe('7')
    expect(select.closest('.achat__tasks')).toBe(period.closest('.achat__tasks'))
    // A draft needs an open message.
    expect(screen.queryByRole('button', { name: 'Draft a reply to the open message' })).toBeNull()
  })
  it('names the last chosen task on the menu button, and arrow keys start nothing', async () => {
    await openLive()
    const opener = screen.getByLabelText('Aielia task')
    expect(opener.textContent).toBe('Ask or do…')
    fireEvent.click(opener)
    const before = seen.length
    fireEvent.keyDown(opener, { key: 'ArrowDown' })
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })
    expect(seen.length).toBe(before)
    expect(opener.textContent).toBe('Ask or do…')
    pick('filing')
    expect(await screen.findByText(/Where should my informative mail go\?/)).toBeTruthy()
    await waitFor(() => expect(opener.textContent).toBe('Suggest folders for informative mail'))
    const items = [...opener.closest('details')!.querySelectorAll('button[aria-current="true"]')]
    expect(items.map((b) => b.textContent)).toEqual(['Suggest folders for informative mail'])
  })
  it('a catch-up task answers in the chat with what needs a response, and feeds To do', async () => {
    await openLive()
    pick('catchup', 30)
    expect(await screen.findByText(/What needs a response\? \(last 30 days\)/)).toBeTruthy()
    await vi.waitFor(() => expect(document.querySelector('.achat__rich .wb__list')).toBeTruthy())
    expect(screen.getByRole('button', { name: /^To do, \d+ open$/ })).toBeTruthy()
  })
  it('the activity of a task is not left under the chat: only its summary stays', async () => {
    await openLive()
    pick('catchup', 30)
    await vi.waitFor(() => expect(document.querySelector('.achat__rich')).toBeTruthy())
    expect(screen.queryByText(/What Aielia is doing/)).toBeNull()
    expect(document.querySelector('.write__work')).toBeNull()
    expect(seen.length).toBeGreaterThan(0)
  })
  it('the spam group is read-only: no move button, and spam is only ever proposed', async () => {
    await openLive()
    pick('spam', 30)
    await vi.waitFor(() => expect(document.querySelector('.achat__rich')).toBeTruthy())
    expect(screen.queryByRole('button', { name: 'Move to Junk' })).toBeNull()
  })
  it('the chat answers through the read-only mail tools and says what it drew on', async () => {
    await openLive()
    fireEvent.click(await screen.findByRole('button', { name: 'Summarise my unread mail' }))
    expect(await screen.findByText(/Scripted answer about your mail\./)).toBeTruthy()
    expect(chatCalls).toBe(2)
  })
  // A closed <select> takes a new value on an arrow key, and this one acted on the change: one key press started a paid task.
  it('the arrows move through the task menu without starting anything; Enter starts the one task', async () => {
    await openLive()
    const user = userEvent.setup()
    const opener = screen.getByLabelText('Aielia task')
    const before = seen.length
    opener.focus()
    await user.keyboard('{ArrowDown}{ArrowDown}{ArrowUp}')
    expect(opener.closest('details')!.open).toBe(true)
    await new Promise((r) => setTimeout(r, 50))
    expect(seen.length).toBe(before)
    expect(document.querySelector('.achat__rich')).toBeNull()
    await user.keyboard('{Escape}')
    expect(opener.closest('details')!.open).toBe(false)
    await user.keyboard('{ArrowDown}{Enter}')
    await screen.findByText(/What needs a response/)
    await vi.waitFor(() => expect(opener).not.toHaveAttribute('aria-disabled'))
    expect(screen.getAllByText(/What needs a response\? \(/)).toHaveLength(1)
  })
  it('the task menu is unavailable while a task runs', async () => {
    await openLive()
    pick('catchup', 30)
    await vi.waitFor(() => expect(screen.getByLabelText('Aielia task')).toHaveAttribute('aria-disabled'))
    await vi.waitFor(() => expect(screen.getByLabelText('Aielia task')).not.toHaveAttribute('aria-disabled'))
  })
})

describe('a live mailbox is labelled live', () => {
  it('the chat column does not call a real mailbox a sample', async () => {
    await openLive()
    expect(screen.queryByText('Sample mailbox')).toBeNull()
    expect(screen.getAllByText(/Apple Mail on this computer/).length).toBeGreaterThan(0)
  })
})

describe('sender profiles and opening a result', () => {
  it('Sort senders groups the senders by kind in the chat and says newsletters are not spam', async () => {
    await openLive()
    pick('senders', 30)
    expect(await screen.findByText(/Business newsletters and promotions \(\d+\)/)).toBeTruthy()
  })
  it('a "needs a response" item opens that thread in the reader', async () => {
    await openLive()
    pick('catchup', 30)
    await vi.waitFor(() => expect(document.querySelector('.achat__rich button.wb__link')).toBeTruthy())
    const link = document.querySelector('.achat__rich button.wb__link') as HTMLButtonElement
    const subject = link.textContent!
    fireEvent.click(link)
    await vi.waitFor(() => expect(document.querySelector('.email__reader')?.textContent ?? '').toContain(subject.slice(0, 20)))
  })
  it('with a message open, the task menu offers a draft, shown in the chat and not saved', async () => {
    await openLive()
    pick('catchup', 30)
    await vi.waitFor(() => expect(document.querySelector('.achat__rich button.wb__link')).toBeTruthy())
    fireEvent.click(document.querySelector('.achat__rich button.wb__link') as HTMLButtonElement)
    fireEvent.click(screen.getByLabelText('Aielia task'))
    await vi.waitFor(() => expect(screen.getByRole('button', { name: 'Draft a reply to the open message' })).toBeTruthy())
    pick('draft')
    expect(await screen.findByText(/Shown here only\. It is not saved to Mail and not sent\./)).toBeTruthy()
  })
})

describe('moving filed mail from the screen', () => {
  it('moves only after the owner confirms the review, and undo puts it back', async () => {
    informative = true
    const source = new FixtureLocalSource(generateSyntheticMailbox({ seed: 2, now: new Date().toISOString() }))
    const boxes = await source.mailboxes()
    const moves: string[] = []
    const actions: LocalMailActions = {
      async move(refs, dest) { const to = boxes.find((b) => b.path.join('/') === dest.join('/'))!; moves.push(`${refs.length}:${to.path.join('/')}`); for (const r of refs) source.moveAsNewRow(r.rowid, to.rowid) },
      async setRead() {}, async setFlagged() {}, async createDraft() {},
    }
    await openLive({ source, actions })
    expect(screen.getByText(/moves mail only when you confirm it/)).toBeTruthy()
    pick('filing', 30)
    fireEvent.click(await screen.findByRole('button', { name: /^Review \d+ moves?$/ }))
    expect(moves).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: /^Move \d+ emails?$/ }))
    expect(await screen.findByText(/^Moved \d+ messages?:$/)).toBeTruthy()
    expect(moves).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(await screen.findByText(/\d+ put back in the inbox/)).toBeTruthy()
    expect(moves).toHaveLength(2)
    expect(moves[1]!.split(':')[0]).toBe(moves[0]!.split(':')[0]) // all go back in one call
    expect(screen.queryByText(/left as they are/)).toBeNull()
  })
})
