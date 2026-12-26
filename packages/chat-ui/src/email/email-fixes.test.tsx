// Defects found by trying the Email screen with a real model, on the invented mailbox: a typed reply lost when another message was clicked,
// To do corrections lost on restart, the answer's markdown and its list of mail, and a few words.
import { describe, it, expect, afterEach, vi, beforeEach } from 'vitest'
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react'
import { createSampleMailbox, type SampleMailbox } from './sample-mode'
import { SampleMailboxView } from './SampleMailboxView'
import { resetKept } from './kept'

// What is kept outside the screens would otherwise carry from one case into the next.
beforeEach(() => { resetKept() })

afterEach(() => { cleanup(); localStorage.clear() })

async function open(change: (s: SampleMailbox) => void = () => undefined): Promise<SampleMailbox> {
  window.matchMedia = ((q: string) => ({ matches: Number(/min-width: (\d+)px/.exec(q)?.[1] ?? Infinity) <= 1400, media: q, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia
  Object.defineProperty(window, 'innerWidth', { value: 1400, configurable: true }) // wide enough for the reader beside the list
  const s = await createSampleMailbox()
  change(s)
  render(<SampleMailboxView sample={s} onConnect={() => undefined} />)
  return s
}

const rows = (): HTMLElement[] => screen.getAllByRole('option').filter((o) => o.classList.contains('mlist__row'))
const openRow = (i: number): void => { fireEvent.click(rows()[i]!) }
const replyText = (): HTMLTextAreaElement => screen.getByLabelText('Reply text') as HTMLTextAreaElement

describe('a reply being typed', () => {
  it('is still there after another message was opened and this one again', async () => {
    await open()
    openRow(0)
    fireEvent.click(await screen.findByRole('button', { name: 'Reply' }))
    fireEvent.change(replyText(), { target: { value: 'Half a sentence' } })
    openRow(1)
    expect(screen.queryByLabelText('Reply text')).toBeNull()
    openRow(0)
    expect(replyText().value).toBe('Half a sentence')
    // And after a reply was opened on the other message too.
    openRow(1)
    fireEvent.click(screen.getByRole('button', { name: 'Reply' }))
    fireEvent.change(replyText(), { target: { value: 'Another' } })
    openRow(0)
    expect(replyText().value).toBe('Half a sentence')
    openRow(1)
    expect(replyText().value).toBe('Another')
  })

  it('stays closed once closed, and Reply brings the text back', async () => {
    await open()
    openRow(0)
    fireEvent.click(await screen.findByRole('button', { name: 'Reply' }))
    fireEvent.change(replyText(), { target: { value: 'Later' } })
    fireEvent.click(screen.getByRole('button', { name: 'Close reply' }))
    expect(screen.queryByLabelText('Reply text')).toBeNull()
    openRow(1)
    openRow(0)
    expect(screen.queryByLabelText('Reply text')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Reply' }))
    expect(replyText().value).toBe('Later')
  })

  it('says Sent once', async () => {
    await open()
    openRow(0)
    fireEvent.click(await screen.findByRole('button', { name: 'Reply' }))
    fireEvent.change(replyText(), { target: { value: 'Done.' } })
    fireEvent.click(screen.getByRole('button', { name: 'Review and send' }))
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Send' }))
    expect(await screen.findByText('Sample mailbox: nothing was really sent.')).toBeTruthy()
    expect(screen.getAllByText('Sample mailbox: nothing was really sent.')).toHaveLength(1)
  })
})

describe('To do', () => {
  it('a correction is still there after a restart', async () => {
    await open()
    fireEvent.click(screen.getByRole('button', { name: /^To do, / }))
    fireEvent.click(screen.getAllByRole('button', { name: /^Not urgent: / })[0]!)
    expect(screen.getByText('You said this is not urgent.')).toBeTruthy()
    cleanup()
    await open()
    fireEvent.click(screen.getByRole('button', { name: /^To do, / }))
    expect(screen.getByText('You said this is not urgent.')).toBeTruthy()
  })
})

describe('an answer in the chat', () => {
  it('draws bold, links to the mail it used, and never loads an image', async () => {
    let asked: unknown
    const s = await open((x) => {
      x.ask = async (_t, context) => {
        asked = context
        return { reply: 'The **report** is due. ![x](https://evil.example/p.png) [here](https://evil.example/q) Ask a@b.example today.', model: 'app', cited: [1, 2, 3, 4, 5].map((n) => ({ threadId: x.inbox[0]!.threadId + (n > 1 ? `-${n}` : ''), subject: `Mail ${n}` })) }
      }
    })
    fireEvent.change(screen.getByLabelText('Ask Aielia'), { target: { value: 'What is due?' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect((await screen.findByText('report')).tagName).toBe('STRONG')
    // A bare address is written once; other words keep the address they lead to.
    expect(document.querySelector('.achat')!.textContent).toContain('here (https://evil.example/q) Ask a@b.example today.')
    expect(document.querySelector('.achat img')).toBeNull()
    expect(document.querySelector('.achat__md a')).toBeNull()
    expect((asked as { abilities?: unknown }).abilities).toEqual(s.actions.abilities(s.inbox[0]!.accountId))
    const used = screen.getByRole('list', { name: 'Mail this answer used' })
    expect(within(used).getAllByRole('button').map((b) => b.textContent)).toEqual(['Mail 1', 'Mail 2', 'Mail 3', '2 more'])
    fireEvent.click(within(used).getByRole('button', { name: 'Mail 1' }))
    expect(await screen.findByRole('article', { name: 'Message' })).toBeTruthy()
  })
})

describe('reply to all and forward', () => {
  const addCopy = async (s: SampleMailbox): Promise<void> => {
    const m = s.inbox[0]!
    m.to = [...m.to, { address: 'second@example.com' }]
    m.cc = [{ address: 'third@example.com' }]
  }
  it('Reply all addresses everyone but the owner, and keeps Cc as Cc', async () => {
    const s = await open((x) => { delete x.loadFolder; void addCopy(x) })
    fireEvent.click(rows().find((r) => r.getAttribute('data-id') === s.inbox[0]!.id)!)
    fireEvent.click(await screen.findByRole('button', { name: 'Reply all' }))
    const to = document.querySelector('.reply__to')!.textContent!
    expect(to).toContain('second@example.com')
    expect(to).toContain(s.inbox[0]!.from.address)
    expect(to).not.toContain(s.provider.account.address)
    expect((screen.getByLabelText('Cc') as HTMLInputElement).value).toBe('third@example.com')
  })
  it('Forward quotes the message, asks for the address and still needs the approval', async () => {
    const s = await open()
    openRow(0)
    fireEvent.click(await screen.findByRole('button', { name: 'Forward' }))
    const text = (screen.getByLabelText('Message text') as HTMLTextAreaElement).value
    expect(text).toContain('Forwarded message')
    expect((screen.getByLabelText('Subject') as HTMLInputElement).value).toMatch(/^Fwd: /)
    const send = vi.spyOn(s.provider, 'send')
    fireEvent.change(screen.getByLabelText('To'), { target: { value: 'pat@example.com' } })
    fireEvent.click(screen.getByRole('button', { name: 'Review and send' }))
    expect(await screen.findByRole('alertdialog')).toBeTruthy()
    expect(send).not.toHaveBeenCalled()
  })
})

describe('shortcuts and the command list', () => {
  const press = (key: string, target: Element | Window = window, more: Record<string, boolean> = {}): void => { fireEvent.keyDown(target, { key, ...more }) }
  it('j opens a message, r replies, e archives, z takes it back', async () => {
    const s = await open()
    press('j')
    expect(await screen.findByRole('article', { name: 'Message' })).toBeTruthy()
    press('r')
    expect(screen.getByLabelText('Reply text')).toBeTruthy()
    // Keys typed into the reply are text, not commands.
    press('e', replyText())
    expect(screen.getByRole('article', { name: 'Message' })).toBeTruthy()
    press('Escape')
    const archive = s.folders.find((f) => f.kind === 'archive')!.id
    const before = (await s.loadFolder!(archive)).length
    press('j')
    press('e')
    expect(await screen.findByText(/Archived \d+ message/)).toBeTruthy()
    expect((await s.loadFolder!(archive)).length).toBeGreaterThan(before)
    press('z')
    await vi.waitFor(async () => expect((await s.loadFolder!(archive)).length).toBe(before))
  })
  it('? lists the commands with their keys, and typing filters them', async () => {
    await open()
    press('?')
    const box = screen.getByRole('dialog', { name: 'Commands and shortcuts' })
    expect(within(box).getByText('Write a message')).toBeTruthy()
    fireEvent.change(within(box).getByLabelText('Find a command'), { target: { value: 'go arch' } })
    expect(within(box).getAllByRole('option').map((o) => o.textContent)).toEqual(['Go to Archive', 'Ask Aielia: go arch'])
    fireEvent.keyDown(within(box).getByLabelText('Find a command'), { key: 'Enter' })
    await vi.waitFor(() => expect(screen.getByRole('heading', { name: 'Archive' })).toBeTruthy())
    expect(screen.queryByRole('dialog', { name: 'Commands and shortcuts' })).toBeNull()
  })
  it('Ctrl+K opens it from the search box', async () => {
    await open()
    press('k', screen.getByLabelText('Search mail'), { ctrlKey: true })
    expect(screen.getByRole('dialog', { name: 'Commands and shortcuts' })).toBeTruthy()
  })
})

describe('snooze', () => {
  it('takes the message out of the inbox, and Undo brings it back', async () => {
    const s = await open()
    const id = s.inbox[0]!.id
    const inbox = s.folders.find((f) => f.kind === 'inbox')!.id
    const has = async (): Promise<boolean> => (await s.loadFolder!(inbox)).some((m) => m.id === id)
    fireEvent.click(rows().find((r) => r.getAttribute('data-id') === id)!)
    const opener = await screen.findByLabelText('Snooze')
    fireEvent.click(opener)
    fireEvent.click(within(opener.closest('details')!).getAllByRole('button')[1]!)
    expect(await screen.findByText(/Snoozed \d+ messages? until .*Aielia is next opened/)).toBeTruthy()
    expect(await has()).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await vi.waitFor(async () => expect(await has()).toBe(true))
  })
})
