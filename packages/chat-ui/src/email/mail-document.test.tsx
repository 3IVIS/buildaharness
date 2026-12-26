import { describe, expect, it } from 'vitest'
import type { Message } from '@buildaharness/aielia'
import { markdownToHtml } from '@buildaharness/runtime'
import { mailDocument, todoDocument } from './mail-document'

const message = (over: Partial<Message>): Message => ({ id: 'm1', accountId: 'a', threadId: 't', folderIds: [], subject: 'Invoice', from: { name: 'Bank', address: 'x@evil.example' }, to: [{ address: 'me@example.org' }], cc: [], date: '2026-12-01T10:00:00Z', textBody: '', snippet: '', flags: { read: true, starred: false }, attachments: [], ...over }) as Message

describe('a conversation as a document', () => {
  it('shows mail text as written: no hidden link, no headings, each line kept', () => {
    const doc = mailDocument([message({ textBody: '# Pay now\n[your bank](http://evil.example/x)\n- one | two\n<http://also.example>' })])
    const html = markdownToHtml(doc.markdown)
    expect(html).not.toContain('<a ')
    expect(html.match(/<h1>/g)).toHaveLength(1)
    expect(html).not.toContain('<li>')
    expect(html).not.toContain('<table>')
    expect(html).toContain('# Pay now<br>[your bank](http://evil.example/x)<br>- one | two<br>&lt;http://also.example&gt;')
    expect(html).toContain('From: Bank &lt;x@evil.example&gt;')
  })

  it('keeps the messages of a conversation in order, and leaves out what an HTML mail hides', () => {
    const doc = mailDocument([
      message({ id: 'm2', date: '2026-12-02T10:00:00Z', textBody: 'second' }),
      message({ id: 'm1', htmlBody: '<p>first</p><p style="display:none">secret</p><script>bad()</script>' }),
    ])
    expect(doc.title).toBe('Invoice')
    expect(doc.markdown.indexOf('first')).toBeLessThan(doc.markdown.indexOf('second'))
    expect(doc.markdown).not.toContain('secret')
    expect(doc.markdown).not.toContain('bad')
  })
})

describe('the To do list as a document', () => {
  it('keeps the groups, leaves empty ones out and shows a title as written', () => {
    const html = markdownToHtml(todoDocument([{ label: 'Do now', items: [{ title: '[Pay](http://evil.example)', reason: 'Asks for payment' }] }, { label: 'Later', items: [] }]))
    expect(html).toContain('<h2>Do now</h2>')
    expect(html).not.toContain('Later')
    expect(html).not.toContain('<a ')
    expect(html).toContain('[Pay](http://evil.example)')
  })
})
