// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { frameHeight, frameTraits } from './reader-frame'
import { sanitizeMailHtml, sanitizeMailText } from './reader-html'
import { MailReader } from './MailReader'

const base = { id: 'x', threadId: 't', accountId: 'a', folderIds: [], from: { address: 's@example.com' }, to: [], cc: [], subject: 'S', date: '2026-01-02T03:04:00Z', textBody: 'Hello', flags: { read: true }, attachments: [] }
const dark = (): void => { for (const [k, v] of [['--text', '#e7e9ee'], ['--surface', '#1b1e23'], ['--muted', '#9aa1ad'], ['--accent', '#6f9cf2']]) document.documentElement.style.setProperty(k!, v!) }

afterEach(() => { cleanup(); document.documentElement.removeAttribute('style') })

describe('the reader frame', () => {
  it('keeps the white page for mail with its own colours or pictures', () => {
    expect(frameTraits(sanitizeMailHtml('<p style="color:red">a</p>').srcdoc).ownColours).toBe(true)
    expect(frameTraits(sanitizeMailHtml('<img src="data:image/png;base64,AA==">').srcdoc)).toEqual({ ownColours: true, fits: false })
    expect(frameTraits(sanitizeMailText('color: red').srcdoc)).toEqual({ ownColours: false, fits: true })
  })

  it('is taller for more text', () => {
    const view = sanitizeMailText('')
    expect(frameHeight('one line', view, 600)).toBeLessThan(frameHeight('a\n'.repeat(20), view, 600))
  })

  it('takes the dark theme for plain mail, still sandboxed and loading nothing', async () => {
    dark()
    render(<MailReader message={base as never} />)
    const frame = screen.getByTitle('Message body')
    await waitFor(() => expect(frame.getAttribute('srcdoc')).toContain('background:#1b1e23'))
    expect(frame.getAttribute('sandbox')).toBe('')
    expect(frame.getAttribute('srcdoc')).toContain("default-src 'none'")
  })

  it('leaves a mail that sets colours as it was made', () => {
    dark()
    render(<MailReader message={{ ...base, htmlBody: '<p style="color:#111">a</p>' } as never} />)
    expect(screen.getByTitle('Message body').getAttribute('srcdoc')).not.toContain('#1b1e23')
  })
})
