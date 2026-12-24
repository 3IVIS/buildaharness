import { describe, expect, it } from 'vitest'
import { decideSender, forgetSender, readSenderDecisions, screenSenders } from './mail-screener'
import type { Message } from './model'

const ME = 'sam@example.com'
const folders = [{ id: 'in', kind: 'inbox' as const }, { id: 'sent', kind: 'sent' as const }, { id: 'arc', kind: 'archive' as const }]
const msg = (id: string, from: string, date = '2026-11-10T00:00:00.000Z', folder = 'in', to = ME): Message => ({
  id, accountId: 'a', threadId: `t${id}`, providerId: id, folderIds: [folder], from: { address: from }, to: [{ address: to }], cc: [], subject: `S${id}`, date,
  headers: {}, textBody: 'x', attachments: [], flags: { read: true, starred: false, draft: false },
})
const opts = { folders, ownAddresses: [ME], decisions: [], now: '2026-11-20T00:00:00.000Z' }

describe('screening new senders', () => {
  it('groups only senders that are new: not written to, not kept, not seen long ago', () => {
    const mail = [msg('1', 'new@x.com'), msg('2', 'known@x.com'), msg('3', ME, undefined, 'sent', 'known@x.com'), msg('4', 'kept@x.com'), msg('5', 'kept@x.com', undefined, 'arc'), msg('6', 'old@x.com', '2026-01-01T00:00:00.000Z'), msg('7', 'old@x.com')]
    expect(screenSenders(mail, opts).fresh.map((s) => s.sender)).toEqual(['new@x.com'])
  })
  it('suggests from the judged kind, and only a decision changes anything', () => {
    const records = new Map([['bad@x.com', { kind: 'suspicious' as const, reason: 'A scam.' }], ['ok@x.com', { kind: 'person' as const, reason: 'A person.' }], ['who@x.com', { kind: 'unknown' as const, reason: '?' }]])
    const mail = [msg('1', 'bad@x.com'), msg('2', 'ok@x.com'), msg('3', 'who@x.com')]
    const by = Object.fromEntries(screenSenders(mail, { ...opts, records }).fresh.map((s) => [s.sender, s.suggestion?.decision]))
    expect(by).toEqual({ 'bad@x.com': 'block', 'ok@x.com': 'allow', 'who@x.com': undefined })
    const decisions = decideSender(decideSender([], 'Bad@x.com', 'block', 'now'), 'ok@x.com', 'allow', 'now')
    const after = screenSenders(mail, { ...opts, decisions })
    expect(after.fresh.map((s) => s.sender)).toEqual(['who@x.com'])
    expect(after.blocked.map((s) => s.sender)).toEqual(['bad@x.com'])
    expect(screenSenders(mail, { ...opts, decisions: forgetSender(decisions, 'bad@x.com') }).blocked).toEqual([])
    expect(readSenderDecisions(JSON.stringify([...decisions, { sender: 1 }]))).toEqual(decisions)
    expect(readSenderDecisions('{')).toEqual([])
  })
})
