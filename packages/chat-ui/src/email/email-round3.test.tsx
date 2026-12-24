// Defects from the third round of trying the Email screen: the reading height of HTML and long plain mail, search and the keyboard where the
// message takes the list's place, the way back to To do, and touch sizes, the settings sheet's Tab and the mailbox's notice.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { useState } from 'react'
import { EmailLayout } from './EmailLayout'
import { MailReader } from './MailReader'
import { SettingsSheet } from './SettingsSheet'

const original = window.matchMedia
const width = (px: number): void => {
  window.matchMedia = ((q: string) => ({ matches: Number(/min-width: (\d+)px/.exec(q)?.[1] ?? Infinity) <= px, media: q, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia
  Object.defineProperty(window, 'innerWidth', { value: px, configurable: true })
}
afterEach(() => { cleanup(); window.matchMedia = original; vi.restoreAllMocks() })

const base = { id: 'x', threadId: 't', accountId: 'a', folderIds: [], from: { address: 's@example.com' }, to: [], cc: [], subject: 'S', date: '2026-01-02T03:04:00Z', textBody: 'Hello', flags: { read: true }, attachments: [] }

describe('the reading height', () => {
  it('gives mail with a table most of the pane, still sandboxed and loading nothing', () => {
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600)
    render(<div className="email__reader"><MailReader message={{ ...base, htmlBody: '<table><tr><td>news<img src="https://x.invalid/a.png"></td></tr></table>' } as never} /></div>)
    const frame = screen.getByTitle('Message body')
    expect(frame.style.minHeight).toBe('510px')
    expect(frame.getAttribute('sandbox')).toBe('')
    expect(frame.getAttribute('srcdoc')).toContain("default-src 'none'")
    expect(frame.getAttribute('srcdoc')).not.toContain('x.invalid')
  })

  it('measures plain mail rather than guessing, as words only', () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(360)
    const measured: string[] = []
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) { measured.push(this.innerHTML); return 1000 })
    vi.stubGlobal('ResizeObserver', class { observe(): void {} disconnect(): void {} })
    render(<MailReader message={{ ...base, textBody: '<img src=x> and more' } as never} />)
    vi.unstubAllGlobals()
    expect(screen.getByTitle('Message body').style.height).toBe('1036px')
    expect(measured.at(-1)).toBe('&lt;img src=x&gt; and more')
  })
})

function Screen(): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  return (
    <EmailLayout
      readerOpen={open} search={query} showMail={open ? 'm' : query} onBack={() => setOpen(false)}
      actions={<input aria-label="Search mail" value={query} onChange={(e) => setQuery(e.target.value)} />}
      folders={<p>folders</p>}
      list={<div role="listbox" tabIndex={0} aria-label="Messages"><button type="button" onClick={() => setOpen(true)}>a message</button></div>}
      reader={<p>the reader</p>}
      todo={<button type="button" className="email-todo__title" onClick={() => setOpen(true)}>Answer Bo</button>}
    />
  )
}
const press = (el: HTMLElement): void => { el.focus(); fireEvent.click(el) }
const back = (): HTMLElement => screen.getByRole('button', { name: 'Back to the list' })

describe('where the message takes the list’s place', () => {
  it('shows the results when something is typed in Search', () => {
    width(390)
    render(<Screen />)
    press(screen.getByText('a message'))
    const search = screen.getByLabelText('Search mail')
    search.focus()
    fireEvent.change(search, { target: { value: 'bo' } })
    expect((document.querySelector('.email__list') as HTMLElement).hidden).toBe(false)
    expect(document.activeElement).toBe(search)
    // Opening a result while the words are still there keeps it open.
    press(screen.getByText('a message'))
    expect(back()).toBeTruthy()
  })

  it('hands the keyboard to the back arrow on opening, and to the list on closing', async () => {
    width(390)
    render(<Screen />)
    press(screen.getByText('a message'))
    await waitFor(() => expect(document.activeElement).toBe(back()))
    press(back())
    expect(document.activeElement).toBe(screen.getByRole('listbox'))
  })

  for (const px of [390, 700]) {
    it(`goes back to To do, and to the item, after opening from there (${px})`, async () => {
      width(px)
      render(<Screen />)
      fireEvent.click(screen.getByRole('button', { name: /^To do/ }))
      press(screen.getByText('Answer Bo'))
      await waitFor(() => expect(document.activeElement).toBe(back()))
      press(back())
      await waitFor(() => expect(document.activeElement).toBe(screen.getByText('Answer Bo')))
    })
  }
})

describe('touch, the settings sheet and the notice', () => {
  const css = readFileSync(join(__dirname, 'email.css'), 'utf8')

  it('has no control size below the finger-sized one', () => {
    expect(css).toContain('@media (pointer: coarse) { :root { --email-h: 44px; } }')
    expect(css).not.toMatch(/min-(height|width): 40px/)
  })

  it('does not cut the mailbox’s notice on a phone', () => {
    expect(css).toMatch(/\.write\.email-shell \.write__sample-text \{ flex: 1 1 100%;[^}]*white-space: normal/)
  })

  it('keeps Tab inside the sheet', () => {
    render(<SettingsSheet onClose={() => undefined}><button type="button">one</button><button type="button">two</button></SettingsSheet>)
    const close = screen.getByRole('button', { name: 'Close settings' })
    const last = screen.getByText('two')
    expect(fireEvent.keyDown(close, { key: 'Tab', shiftKey: true })).toBe(false)
    expect(document.activeElement).toBe(last)
    expect(fireEvent.keyDown(last, { key: 'Tab' })).toBe(false)
    expect(document.activeElement).toBe(close)
  })
})
