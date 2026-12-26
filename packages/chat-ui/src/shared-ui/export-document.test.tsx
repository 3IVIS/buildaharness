import { afterEach, describe, expect, it, vi } from 'vitest'
import { printDocument } from './print-document'
import { TEXT_CHOICES } from './export-document'

afterEach(() => { vi.restoreAllMocks(); document.body.innerHTML = '' })

describe('PDF through print', () => {
  it('lays the text out for printing under its name, then clears up', async () => {
    document.title = 'Aielia'
    let during = { title: '', html: '', marked: false }
    window.print = vi.fn(() => { during = { title: document.title, html: document.querySelector('.print-root')!.innerHTML, marked: document.body.classList.contains('printing-document') } })
    await printDocument('# Plan\n\nA **bold** <script>x</script> [bad](javascript:alert(1))', { title: 'Office: move' })
    expect(during.title).toBe('Office move')
    expect(during.marked).toBe(true)
    expect(during.html).toContain('<h1>Plan</h1>')
    expect(during.html).toContain('<strong>bold</strong>')
    expect(during.html).not.toContain('<script')
    expect(during.html).not.toContain('javascript:')
    window.dispatchEvent(new Event('afterprint'))
    expect(document.querySelector('.print-root')).toBeNull()
    expect(document.title).toBe('Aielia')
    expect(document.body.classList.contains('printing-document')).toBe(false)
  })

  it('every app gets PDF, Markdown, Word and HTML', () => {
    expect(TEXT_CHOICES.map((c) => c.id)).toEqual(['pdf', 'markdown', 'word', 'html'])
  })
})
