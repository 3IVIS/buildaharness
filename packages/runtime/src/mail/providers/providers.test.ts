import { describe, expect, it } from 'vitest'
import { parseMail } from './imap-mime'
import { GmailEmailProvider, GraphEmailProvider, ImapEmailProvider, buildRawMessage, parseRawMessage, imapQuote, uidSet, encodeMailboxName, decodeMailboxName, imapPreset, networkFromFetch, SignInNeededError } from '../index'

describe('mail_providers (runtime copy)', () => {
  it('exports the three providers and the ports', () => {
    expect(typeof GmailEmailProvider).toBe('function')
    expect(typeof GraphEmailProvider).toBe('function')
    expect(typeof ImapEmailProvider).toBe('function')
    expect(typeof networkFromFetch).toBe('function')
    expect(new SignInNeededError('missing', 'x').reason).toBe('missing')
  })
  it('round-trips a raw message and IMAP wire helpers', () => {
    const raw = buildRawMessage({ from: { address: 'a@x.org' }, to: [{ address: 'b@y.org' }], subject: 'Grüße', textBody: 'hello' })
    expect(parseRawMessage(raw).textBody).toContain('hello')
    expect(imapQuote('a"b')).toBe('"a\\"b"')
    expect(uidSet([1, 2, 3, 7])).toBe('1:3,7')
    expect(decodeMailboxName(encodeMailboxName('Entwürfe'))).toBe('Entwürfe')
    expect(imapPreset('nonexistent')).toBeUndefined()
  })
})

describe('a mail with only HTML', () => {
  it('is read with its entity codes decoded', () => {
    const html = "<style>p{}</style><p>It&#39;s 5&nbsp;o&#8217;clock &mdash; R&amp;D&apos;s <b>bud</b>get</p><p>Second&hellip;</p>"
    const raw = `From: a@x.org\r\nContent-Type: text/html; charset=utf-8\r\n\r\n${html}`
    expect(parseMail(raw).textBody).toBe('It\'s 5 o’clock — R&D\'s budget\nSecond…')
  })
})
