// Nine faults a reviewer found on the Email screens. Layout itself was looked at in a browser; here the rules that make it are held.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { FirstRun } from './FirstRun'
import { MailActionButtons } from './mail-actions'
import { MailReader } from './MailReader'
import { MessageList } from './MessageList'
import { SampleMailboxView } from './SampleMailboxView'
import { createSampleMailbox } from './sample-mode'
import { forgetKept } from './kept'

const original = window.matchMedia
const width = (px: number): void => {
  window.matchMedia = ((q: string) => ({ matches: Number(/min-width: (\d+)px/.exec(q)?.[1] ?? Infinity) <= px, media: q, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia
  Object.defineProperty(window, 'innerWidth', { value: px, configurable: true })
}
afterEach(() => { cleanup(); window.matchMedia = original; localStorage.clear(); forgetKept(); vi.restoreAllMocks() })

const css = readFileSync(join(__dirname, 'email.css'), 'utf8')
const mailbox = async (px = 1280): Promise<void> => {
  width(px)
  render(<SampleMailboxView sample={await createSampleMailbox()} onConnect={() => undefined} />)
}
const folder = (name: RegExp): void => { fireEvent.click(within(document.querySelector('.email__tree') as HTMLElement).getByRole('button', { name })) }
const openFolders = (): void => { if (!document.querySelector('.email__tree')) fireEvent.click(screen.getAllByRole('button', { name: /^Folders/ })[0]!) }
const row = (): HTMLElement => screen.getAllByRole('option')[0]!
const write = (): void => { fireEvent.click(screen.getByRole('button', { name: 'Write a message' })) }
const field = (label: string): HTMLInputElement => screen.getByLabelText(label) as HTMLInputElement

describe('the Connect screen', () => {
  it('starts the keyboard at its heading', () => {
    render(<FirstRun state={{ account: false, connection: false }} onSaveConnection={vi.fn()} onSample={vi.fn()} />)
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Your own mail needs the desktop app' }))
  })

  it('has room under the heading and links tall enough to press', () => {
    expect(css).toMatch(/\.email-firstrun section \{[^}]*gap: var\(--sp-4\)/)
    expect(css).toMatch(/@media \(pointer: coarse\) \{\s*#root \.email-firstrun section a, #root \.email-firstrun \.write__link[^{]*\{[^}]*min-height: 44px/)
  })
})

describe('New senders', () => {
  it('shows the whole address being judged', () => {
    expect(css).toMatch(/\.new-senders__who \{ white-space: normal; overflow-wrap: anywhere; \}/)
  })

  it('takes the pane on a phone, with one thing to scroll', () => {
    expect(css).toMatch(/:has\(\.new-senders\[open\]\) \.mailpane__body \{[^}]*visibility: hidden/)
    expect(css).toContain('.new-senders ul { max-height: none; overflow: visible; }')
  })
})

describe('the reading column', () => {
  it('holds the reply and the writing style to the message’s width', () => {
    expect(css).toContain('.email__reader .reply, .email__reader .voice-fold { padding-inline: var(--reader-inset); }')
  })
})

describe('Discard', () => {
  it('throws a new message away, and Undo brings it back', async () => {
    await mailbox()
    write()
    fireEvent.change(field('Subject'), { target: { value: 'Half a thought' } })
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    expect(screen.queryByRole('region', { name: 'New message' })).toBeNull()
    write()
    expect(field('Subject').value).toBe('')
    // The offer would write over the message just started, so it is gone.
    expect(screen.queryByText('Message discarded.')).toBeNull()
    fireEvent.change(field('Subject'), { target: { value: 'Second' } })
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(field('Subject').value).toBe('Second')
    expect(screen.queryByText('Message discarded.')).toBeNull()
  })

  it('still keeps the text on Close', async () => {
    await mailbox()
    write()
    fireEvent.change(field('Subject'), { target: { value: 'Kept' } })
    fireEvent.click(screen.getByRole('button', { name: 'Close message' }))
    write()
    expect(field('Subject').value).toBe('Kept')
  })

  it.each([390, 1280])('offers one Undo for a reply, beside the mail it answered (%i)', async (px) => {
    await mailbox(px)
    fireEvent.click(row())
    fireEvent.click(await screen.findByRole('button', { name: 'Reply' }))
    fireEvent.change(field('Reply text'), { target: { value: 'Not yet' } })
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    expect(screen.queryByRole('region', { name: 'Reply' })).toBeNull()
    expect(screen.getAllByRole('button', { name: 'Undo' })).toHaveLength(1)
    expect(screen.getByText('Message discarded.').closest('.email__reader')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(field('Reply text').value).toBe('Not yet'))
  })
})

describe('the notice after sending', () => {
  it('goes when another folder is opened', async () => {
    await mailbox()
    write()
    fireEvent.change(field('To'), { target: { value: 'ada@example.com' } })
    fireEvent.change(field('Subject'), { target: { value: 'Hi' } })
    fireEvent.change(field('Message text'), { target: { value: 'Hello' } })
    fireEvent.click(screen.getByRole('button', { name: 'Review and send' }))
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Send' }))
    await screen.findByText('Sample mailbox: nothing was really sent.')
    openFolders()
    folder(/^Sent/)
    expect(screen.queryByText('Sample mailbox: nothing was really sent.')).toBeNull()
  })
})

describe('Sent and Drafts rows', () => {
  const base = { id: 'm', threadId: 't', accountId: 'a', folderIds: ['sent'], from: { name: 'Me', address: 'me@example.com' }, to: [{ name: 'Ada', address: 'ada@example.com' }, { address: 'bo@example.com' }], cc: [], subject: 'S', date: '2026-01-02T03:04:00Z', textBody: 'x', flags: { read: true }, attachments: [] }
  const from = (): string => document.querySelector('.mlist__from')!.textContent!

  it('name who the message is to', () => {
    render(<MessageList messages={[base as never]} recipientsIn="sent" />)
    expect(from()).toBe('To: Ada, bo@example.com')
  })

  it('name the sender of a search hit from another folder', () => {
    render(<MessageList messages={[{ ...base, folderIds: ['inbox'] } as never]} recipientsIn="sent" />)
    expect(from()).toBe('Me')
  })

  it('are drawn that way in the sample’s Sent folder', async () => {
    await mailbox()
    openFolders()
    folder(/^Sent/)
    await waitFor(() => expect(from()).toMatch(/^To: /))
  })
})

describe('the phone’s More menu', () => {
  const options = (unread: boolean): string[] => {
    cleanup()
    render(<MailActionButtons can={{ move: true, trash: true } as never} folders={[]} onDo={vi.fn()} compact unread={unread} />)
    return [...screen.getByLabelText('More actions').querySelectorAll('option')].map((o) => o.textContent!).filter((t) => t.startsWith('Mark'))
  }

  it('offers only the change that applies', () => {
    expect(options(false)).toEqual(['Mark unread'])
    expect(options(true)).toEqual(['Mark read'])
  })
})

describe('long and many-recipient mail', () => {
  const message = { id: 'm', accountId: 'a', threadId: 't', providerId: 'm', folderIds: [], from: { address: 'a@example.com' }, to: [{ address: 'b@example.com' }], cc: [{ name: 'Carol', address: 'c@example.com' }, { address: 'd@example.com' }], subject: 'S', date: '2026-01-01T10:00:00Z', textBody: 'Hi', attachments: [], flags: { read: true } }

  it('shows who was copied in, styled like To', () => {
    render(<MailReader message={message as never} />)
    const cc = screen.getByText('Cc Carol, d@example.com')
    expect(cc.classList.contains('mail-reader__to')).toBe(true)
    cleanup()
    render(<MailReader message={{ ...message, cc: [] } as never} />)
    expect(screen.queryByText(/^Cc /)).toBeNull()
  })

  it('wraps an unbroken subject and a very long address', () => {
    expect(css).toContain('.mail-reader__subject, .reply__to { overflow-wrap: anywhere; }')
    expect(css).toContain('.reply__head strong { min-width: 0; overflow-wrap: anywhere; }')
  })

  it('does not hide recipients in a scroll of their own', () => {
    for (const rule of css.match(/[^\n{}]*\.mail-reader__(?:to|cc)\b[^{}]*\{[^}]*\}/g) ?? []) expect(rule).not.toMatch(/max-height|overflow-y/)
  })

  it('stacks Cc and Bcc on phones', () => {
    expect(css).toMatch(/@media \(max-width: 639px\) \{ \.reply__copies \{ grid-template-columns: 1fr; \} \}/)
  })
})

describe('marking read or unread', () => {
  const offered = (unread: boolean | undefined): string[] => {
    cleanup()
    render(<MailActionButtons can={{ move: true, trash: true } as never} folders={[]} onDo={vi.fn()} {...(unread === undefined ? {} : { unread })} />)
    const more = screen.queryByLabelText('More actions')
    return [...screen.queryAllByRole('button', { name: /^Mark/ }).map((b) => b.getAttribute('aria-label')!), ...[...(more?.querySelectorAll('option') ?? [])].map((o) => o.textContent!).filter((t) => t.startsWith('Mark'))]
  }

  it('offers the open message only what applies, and mixed rows both', () => {
    expect(offered(false)).toEqual(['Mark unread'])
    expect(offered(true)).toEqual(['Mark read'])
    expect(offered(undefined)).toEqual(['Mark unread', 'Mark read'])
  })
})
