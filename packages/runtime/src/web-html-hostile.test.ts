import { describe, expect, it } from 'vitest'
import { htmlToMarkdown, htmlToPlainText, htmlTitle } from './web-html'

describe('pages with far more tags than any article', () => {
  const hostile = ['<a '.repeat(30_000) + '<p>' + '<b>'.repeat(60_000), '<b>x'.repeat(40_000), '<!--'.repeat(40_000), '<title '.repeat(40_000), '<p>t</p>'.repeat(20_000)]
  it.each(hostile.map((h, i) => [i, h] as const))('converts case %i in well under a second', (_i, html) => {
    const t0 = Date.now()
    htmlToMarkdown(html)
    htmlTitle(html)
    expect(Date.now() - t0).toBeLessThan(1000)
  })

  it('still reads text, skips scripts and styles, and decodes entities', () => {
    const html = `<p>one &amp; two</p><script>alert(1)</script><style>p{}</style>${'<i>'.repeat(9000)}<p>three</p>`
    const text = htmlToMarkdown(html)
    expect(text).toContain('one & two')
    expect(text).toContain('three')
    expect(text).not.toContain('alert')
    expect(text).not.toContain('p{}')
  })

  it('leaves an ordinary article alone: headings, lists and links keep their structure', () => {
    const md = htmlToMarkdown('<article><h1>Title</h1><p>Some <b>bold</b> and <a href="https://example.com/">a link</a>.</p><ul><li>one</li><li>two</li></ul></article>')
    expect(md).toContain('# Title')
    expect(md).toContain('**bold**')
    expect(md).toContain('[a link](https://example.com/)')
    expect(md).toContain('- one')
  })
})

describe('named codes in mail and page text', () => {
  it('reads accented letters and money signs, keeping their case', () => {
    expect(htmlToPlainText('<p>&Eacute;t&eacute; &uuml;ber &pound;5 or &euro;6&trade;</p>').trim()).toBe('Été über £5 or €6™')
  })
})
