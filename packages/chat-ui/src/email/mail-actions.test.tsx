// The screen's actions against the invented mailbox (the fake provider): replying and writing behind the send approval, Archive, Delete and Undo,
// reading, and the other controls that used to do nothing. Nothing here reaches a mail server.
import { describe, it, expect, afterEach, vi, beforeEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor, within, act } from '@testing-library/react'
import { createSampleMailbox, type SampleMailbox } from './sample-mode'
import { SampleMailboxView } from './SampleMailboxView'
import { resetKept } from './kept'

// What is kept outside the screens would otherwise carry from one case into the next.
beforeEach(() => { resetKept() })

afterEach(cleanup)

async function open(change: (s: SampleMailbox) => void = () => undefined): Promise<SampleMailbox> {
  window.matchMedia = ((q: string) => ({ matches: Number(/min-width: (\d+)px/.exec(q)?.[1] ?? Infinity) <= 1400, media: q, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia
  const s = await createSampleMailbox()
  change(s)
  render(<SampleMailboxView sample={s} onConnect={() => undefined} />)
  return s
}

const rows = (): HTMLElement[] => screen.getAllByRole('option').filter((o) => o.classList.contains('mlist__row'))
const openRow = (i = 0): string => { const id = rows()[i]!.getAttribute('data-id')!; fireEvent.click(rows()[i]!); return id }
const inFolder = async (s: SampleMailbox, kind: string): Promise<string[]> => (await s.loadFolder!(s.folders.find((f) => f.kind === kind)!.id)).map((m) => m.id)

describe('acting on an open message', () => {
  it('Delete moves it to Trash, never removes it, and Undo puts it back', async () => {
    const s = await open()
    const remove = vi.spyOn(s.provider, 'delete')
    const id = openRow()
    fireEvent.click(await screen.findByRole('button', { name: 'Delete (moves to Trash)' }))
    expect(await screen.findByText(/Moved \d+ messages? to Trash\./)).toBeTruthy()
    expect(await inFolder(s, 'trash')).toContain(id)
    expect(remove).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(async () => expect(await inFolder(s, 'inbox')).toContain(id))
    expect(await inFolder(s, 'trash')).not.toContain(id)
  })

  it('an Undo that fails says why, stays on offer, and works when pressed again', async () => {
    let failing = false
    const s = await open((box) => {
      const undo = box.actions.undo.bind(box.actions)
      box.actions.undo = async (id) => { if (failing) throw new Error('the connection dropped'); return undo(id) }
    })
    const id = openRow()
    fireEvent.click(await screen.findByRole('button', { name: 'Delete (moves to Trash)' }))
    await screen.findByText(/Moved \d+ messages? to Trash\./)
    failing = true
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await screen.findByText(/could not be undone: the connection dropped/)
    failing = false
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    await waitFor(async () => expect(await inFolder(s, 'inbox')).toContain(id))
    expect(screen.queryByText(/could not be undone/)).toBeNull()
  })

  it('a snooze the device cannot store is said, since nothing would bring that mail back later', async () => {
    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('QuotaExceededError') })
    await open((box) => { delete box.sample })
    openRow()
    await screen.findByRole('toolbar', { name: 'Message actions' })
    const menu = document.querySelector<HTMLElement>('summary[aria-label="Snooze"]')!
    fireEvent.click(menu)
    const details = menu.closest('details')!
    details.open = true
    fireEvent(details, new Event('toggle'))
    fireEvent.click(await waitFor(() => { const b = details.querySelector('button'); expect(b).toBeTruthy(); return b! }))
    expect(await screen.findByText(/would not store the snooze/)).toBeTruthy()
    full.mockRestore()
  })

  it('opening marks it read, and Mark unread takes that back', async () => {
    const s = await open()
    const unread = s.inbox.findIndex((m) => !m.flags.read)
    expect(unread).toBeGreaterThanOrEqual(0)
    const id = s.inbox[unread]!.id
    fireEvent.click(rows().find((r) => r.getAttribute('data-id') === id)!)
    await waitFor(async () => expect((await s.provider.getMessage(id)).flags.read).toBe(true))
    fireEvent.click(await screen.findByRole('button', { name: 'Mark unread' }))
    await waitFor(async () => expect((await s.provider.getMessage(id)).flags.read).toBe(false))
  })

  it('offers nothing an account cannot do', async () => {
    await open((s) => { s.actions.abilities = () => ({ move: false, trash: false, saveDraft: false, send: false }) })
    openRow()
    // Saving a copy changes nothing in the mailbox, so it is the one thing left.
    const bar = await screen.findByRole('toolbar', { name: 'Message actions' })
    expect(Array.from(bar.querySelectorAll('button')).map((b) => b.getAttribute('aria-label'))).toEqual(['Save this conversation'])
    expect(screen.queryByRole('button', { name: 'Write a message' })).toBeNull()
  })

  it('an account that does not send saves to Drafts instead', async () => {
    const s = await open((x) => { x.actions.abilities = () => ({ move: true, trash: true, saveDraft: true, send: false }) })
    const send = vi.spyOn(s.provider, 'send')
    openRow()
    fireEvent.click(await screen.findByRole('button', { name: 'Reply' }))
    fireEvent.change(screen.getByLabelText('Reply text'), { target: { value: 'Noted.' } })
    expect(screen.queryByRole('button', { name: 'Review and send' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Save to Drafts' }))
    expect(await screen.findAllByText('Saved to Drafts.')).toBeTruthy()
    expect(send).not.toHaveBeenCalled()
  })
})

describe('writing', () => {
  it('a reply is sent only after the approval that shows recipients, subject and text, and the sample says nothing really went', async () => {
    const s = await open()
    const send = vi.spyOn(s.provider, 'send')
    const id = openRow()
    const from = (await s.provider.getMessage(id)).from.address
    fireEvent.click(await screen.findByRole('button', { name: 'Reply' }))
    fireEvent.change(screen.getByLabelText('Reply text'), { target: { value: 'I will send it on Thursday.' } })
    fireEvent.click(screen.getByRole('button', { name: 'Review and send' }))
    const approval = await screen.findByRole('alertdialog', { name: 'Approve send' })
    for (const shown of [from, 'Re: ', 'I will send it on Thursday.', 'nothing is really sent']) expect(approval.textContent).toContain(shown)
    expect(send).not.toHaveBeenCalled()
    fireEvent.click(within(approval).getByRole('button', { name: 'Send' }))
    expect(await screen.findAllByText('Sample mailbox: nothing was really sent.')).toBeTruthy()
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('a new message takes To and Subject, and a change after review closes the approval', async () => {
    await open()
    fireEvent.click(screen.getByRole('button', { name: 'Write a message' }))
    fireEvent.change(screen.getByLabelText('To'), { target: { value: 'sam@example.org' } })
    fireEvent.change(screen.getByLabelText('Subject'), { target: { value: 'Lunch' } })
    fireEvent.change(screen.getByLabelText('Message text'), { target: { value: 'Friday?' } })
    fireEvent.click(screen.getByRole('button', { name: 'Review and send' }))
    const approval = await screen.findByRole('alertdialog', { name: 'Approve send' })
    expect(approval.textContent).toContain('sam@example.org')
    expect(approval.textContent).toContain('Lunch')
    fireEvent.change(screen.getByLabelText('Subject'), { target: { value: 'Dinner' } })
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })
})

describe('controls that did nothing', () => {
  it('searching from To do shows the results', async () => {
    await open()
    fireEvent.click(screen.getByRole('button', { name: /^To do/ }))
    expect(screen.getByRole('region', { name: 'To do' })).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Search mail'), { target: { value: 'a' } })
    // On a desktop To do is a panel beside the mail, so the results show next to it.
    await waitFor(() => expect(document.querySelector('.mailpane__meta')!.textContent).toContain('found'))
  })

  it('Not urgent and the group dropdown move the item', async () => {
    await open()
    fireEvent.click(screen.getByRole('button', { name: /^To do/ }))
    const first = screen.getAllByRole('button', { name: /^Not urgent: / })[0]!
    const item = first.closest('li')!.getAttribute('data-item')!
    const groupOf = (): string | null => document.querySelector(`[data-item="${item}"]`)!.closest('section')!.getAttribute('data-group')
    fireEvent.click(first)
    expect(groupOf()).toBe('can_wait')
    fireEvent.change(document.querySelector(`[data-item="${item}"] select`)!, { target: { value: 'schedule' } })
    expect(groupOf()).toBe('schedule')
  })

  it('a message judged probably spam opens with a warning', async () => {
    const s = await open()
    const spam = s.spam.find((x) => s.inbox.some((m) => m.threadId === x.threadId))!
    const m = s.inbox.find((x) => x.threadId === spam.threadId)!
    fireEvent.change(screen.getByLabelText('Search mail'), { target: { value: m.subject } })
    openRow()
    expect(screen.getByLabelText('Message').textContent).toContain('Probably spam.')
  })

  it('selected rows can be archived', async () => {
    const s = await open()
    const id = rows()[0]!.getAttribute('data-id')!
    fireEvent.click(rows()[0]!, { ctrlKey: true })
    const bar = screen.getByText('1 selected').parentElement!
    fireEvent.click(within(bar).getByRole('button', { name: 'Archive' }))
    await waitFor(async () => expect(await inFolder(s, 'archive')).toContain(id))
  })
})

describe('the chat', () => {
  it('is told which message is open and what was said before, and Stop ends the question', async () => {
    const asked: Array<Parameters<SampleMailbox['ask']>> = []
    let finish: () => void = () => undefined
    await open((s) => { s.ask = (...a) => { asked.push(a); return new Promise((r) => { finish = () => r({ reply: 'late answer', model: 'x' }) }) } })
    const id = openRow()
    expect(screen.getByText(/^About: /)).toBeTruthy()
    const say = (text: string): void => { fireEvent.change(screen.getByLabelText('Ask Aielia'), { target: { value: text } }); fireEvent.click(screen.getByRole('button', { name: 'Send' })) }
    say('summarise this')
    fireEvent.click(await screen.findByRole('button', { name: 'Stop' }))
    expect(asked[0]![1]!.signal!.aborted).toBe(true)
    finish()
    expect(await screen.findByText('Stopped.')).toBeTruthy()
    say('and the one before?')
    expect(asked[1]![1]!.open!.messageId).toBe(id)
    expect(asked[1]![1]!.history!.map((h) => h.text)).toEqual(['summarise this', 'Stopped.'])
    finish()
  })
})

describe('touch', () => {
  const phoneScreen = (): void => {
    window.innerWidth = 390
    window.matchMedia = ((q: string) => ({ matches: Number(/min-width: (\d+)px/.exec(q)?.[1] ?? Infinity) <= 390, media: q, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia
  }
  afterEach(() => { window.innerWidth = 1024; vi.useRealTimers() })

  it('a swipe to the left snoozes, with Undo, and nothing is deleted', async () => {
    phoneScreen()
    const s = await createSampleMailbox()
    render(<SampleMailboxView sample={s} onConnect={() => undefined} />)
    const id = rows()[0]!.getAttribute('data-id')!
    const swipe = rows()[0]!.closest('.phone-swipe__row')!
    const at = (type: string, clientX: number): void => { fireEvent(swipe, Object.assign(new MouseEvent(type, { bubbles: true, clientX, clientY: 0 }), { pointerId: 1 })) }
    at('pointerdown', 300); at('pointermove', 100); at('pointerup', 100)
    expect(await screen.findByText(/^Snoozed \d+ messages? until/)).toBeTruthy()
    expect(await inFolder(s, 'trash')).not.toContain(id)
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(async () => expect(await inFolder(s, 'inbox')).toContain(id))
  })

  it('a long press selects, then a tap adds another, and the bar offers the actions', async () => {
    phoneScreen()
    const s = await createSampleMailbox()
    render(<SampleMailboxView sample={s} onConnect={() => undefined} />)
    vi.useFakeTimers()
    fireEvent.pointerDown(rows()[0]!)
    act(() => { vi.advanceTimersByTime(600) })
    fireEvent.pointerUp(rows()[0]!)
    fireEvent.click(rows()[0]!) // the click that ends the press does not open the message
    expect(screen.getByText('1 selected')).toBeTruthy()
    fireEvent.pointerDown(rows()[1]!); fireEvent.pointerUp(rows()[1]!); fireEvent.click(rows()[1]!)
    expect(screen.getByText('2 selected')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Delete (moves to Trash)' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Clear selection' }))
    expect(screen.queryByText(/selected$/)).toBeNull()
  })
})
