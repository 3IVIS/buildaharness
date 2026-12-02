import { describe, expect, it } from 'vitest'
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
