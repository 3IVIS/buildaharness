// What a second click-through check of Aielia Email still found (2026-12), on the invented mailbox.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, within, waitFor } from '@testing-library/react'
import type { MailProposal } from '@buildaharness/runtime/mail'
import type { FilingView, SpamView } from '@buildaharness/aielia'
import { createSampleMailbox, type SampleMailbox } from './sample-mode'
import { SampleMailboxView } from './SampleMailboxView'
import { FilingReview } from './FilingReview'
import { SpamResult } from './WorkbenchResults'
import { resetKept } from './kept'

beforeEach(() => { resetKept() })
afterEach(() => { cleanup(); localStorage.clear() })

async function open(width = 1400, change: (s: SampleMailbox) => void = () => undefined): Promise<SampleMailbox> {
  window.matchMedia = ((q: string) => ({ matches: Number(/min-width: (\d+)px/.exec(q)?.[1] ?? Infinity) <= width, media: q, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia
  Object.defineProperty(window, 'innerWidth', { value: width, configurable: true })
  const s = await createSampleMailbox()
  change(s)
  render(<SampleMailboxView sample={s} onConnect={() => undefined} />)
  return s
}
const rows = (): HTMLElement[] => screen.getAllByRole('option').filter((o) => o.classList.contains('mlist__row'))
const openRow = async (): Promise<void> => { fireEvent.click(rows()[0]!); await screen.findByRole('article', { name: 'Message' }) }
const press = (key: string): void => { fireEvent.keyDown(document.activeElement ?? document.body, { key }) }
/** A press on something that takes no keyboard: the browser leaves it on the page. */
const pressBlank = (on: Element): void => { fireEvent.pointerDown(on); (document.activeElement as HTMLElement | null)?.blur() }
const settle = (): Promise<unknown> => new Promise((r) => setTimeout(r, 50))

const ENTRIES = [
  ['Reply', 'Reply', true], ['Forward', 'Forward', true], ['Write a message', 'New message', false],
] as const

describe('a press on a blank part of the composer (H4)', () => {
  it.each(ENTRIES)('%s: no key is a mail shortcut afterwards', async (button, region, onMessage) => {
    await open()
    if (onMessage) await openRow()
    const before = rows().length
    fireEvent.click(screen.getByRole('button', { name: button }))
    const composer = screen.getByRole('region', { name: region })
    for (const spot of [composer, composer.querySelector('.reply__head')!, composer.querySelector('.reply__actions')!]) {
      pressBlank(spot)
      for (const key of ['e', '#', 'u', 'j', 'k', 'r', 'f', 'c', 'h', 'z', '/', '?']) press(key)
    }
    await settle()
    expect(screen.getByRole('region', { name: region })).toBeTruthy()
    expect(rows()).toHaveLength(before)
    expect(screen.queryByText(/Archived|Moved|Snoozed|Marked/)).toBeNull()
    expect(screen.queryByRole('dialog', { name: 'Commands and shortcuts' })).toBeNull()
    // Escape still means what it did: the composer is put away.
    pressBlank(screen.getByRole('region', { name: region }))
    press('Escape')
    expect(screen.queryByRole('region', { name: region })).toBeNull()
  })

  it('the writing style under it counts as the composer', async () => {
    await open()
    await openRow()
    fireEvent.click(screen.getByRole('button', { name: 'Reply' }))
    pressBlank(screen.getByText('Your writing style'))
    press('e')
    await settle()
    expect(screen.getByRole('region', { name: 'Reply' })).toBeTruthy()
    expect(screen.queryByText(/Archived/)).toBeNull()
  })

  it('a press elsewhere gives the shortcuts back', async () => {
    await open()
    await openRow()
    fireEvent.click(screen.getByRole('button', { name: 'Reply' }))
    pressBlank(screen.getByRole('article', { name: 'Message' }))
    press('e')
    expect(await screen.findByText(/Archived 1 message/)).toBeTruthy()
  })
})

describe('one Undo for a change the chat applied (L21)', () => {
  const apply = async (width: number): Promise<void> => {
    await open(width, (s) => {
      const first = s.inbox[0]!
      const proposal: MailProposal = { verb: { type: 'archive' }, label: 'Archive', messages: [{ id: first.id, accountId: first.accountId, threadId: first.threadId, subject: first.subject, from: 'sam@example.com', date: first.date }] }
      s.ask = async () => ({ reply: 'One message.', model: 'app', proposal })
    })
    fireEvent.change(screen.getByLabelText('Ask Aielia'), { target: { value: 'archive it' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send', hidden: true }))
    fireEvent.click(await screen.findByRole('button', { name: 'Apply 1 change', hidden: true }))
    await screen.findByText(/Done: archive, 1 message/)
  }

  it('on a tablet only the chat offers it', async () => {
    await apply(768)
    expect(screen.getAllByRole('button', { name: 'Undo', hidden: true })).toHaveLength(1)
  })

  it('on a phone the list keeps its own, marked to go while the chat is over the mail', async () => {
    await apply(390)
    await waitFor(() => expect(document.querySelector('.mail-done__twin button')).toBeTruthy())
  })
})

describe('what a filing move did (H3)', () => {
  const row = (id: string): { threadId: string; subject: string; sender: string; reason: string } => ({ threadId: id, subject: `Mail ${id}`, sender: 's@x.com', reason: 'why' })
  const view: FilingView = { windowDays: 30, threads: 2, informative: 2, needAction: 0, undecided: 0, failedCalls: 0, destinations: [{ id: 'shop', name: 'Eshops' }], groups: [{ folder: 'Eshops', folderId: 'shop', isNew: false, rows: [row('a'), row('b')] }], undecidedRows: [] }

  it('is still said after moving is switched off', async () => {
    const mover = {
      move: vi.fn(async () => ({ moved: [{ folder: 'Eshops', messages: 1 }], total: 1, actionIds: ['act-1'], error: 'Moving mail is switched off for this account. Nothing was sent to the mail server.' })),
      undo: vi.fn(async () => ({ restored: 1, left: 0 })),
    }
    const { rerender } = render(<FilingReview view={view} mover={mover} />)
    fireEvent.click(screen.getByRole('button', { name: 'Review 2 moves' }))
    fireEvent.click(screen.getByRole('button', { name: 'Move 2 emails' }))
    await screen.findByText('Moved 1 message:')
    rerender(<FilingReview view={view} />)
    expect(screen.getByText('Moved 1 message:')).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toMatch(/^The rest were not moved\./)
    expect(screen.queryByText(/nothing has been changed|Nothing was sent/)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
  })

  it('while it is still moving, does not say nothing has changed', () => {
    const mover = { move: vi.fn(() => new Promise<never>(() => undefined)), undo: vi.fn() }
    const { rerender } = render(<FilingReview view={view} mover={mover} />)
    fireEvent.click(screen.getByRole('button', { name: 'Review 2 moves' }))
    fireEvent.click(screen.getByRole('button', { name: 'Move 2 emails' }))
    rerender(<FilingReview view={view} />)
    expect(screen.queryByText(/nothing has been changed/)).toBeNull()
  })
})

describe('counts (L17)', () => {
  it('one thread is not "1 threads"', () => {
    const view = { windowDays: 7, threads: 1, rows: [], unsure: 0, notSpam: 1 } as unknown as SpamView
    render(<SpamResult view={view} />)
    expect(within(document.body).getByText(/1 not spam of 1 thread \(/)).toBeTruthy()
  })
})
