import { describe, expect, it } from 'vitest'
import { unansweredMail, withFollowUps } from './mail-followup'
import type { ScoredTodo } from './mail-todo'
import type { Message } from './model'

const ME = 'sam@example.com'
const now = '2026-11-20T00:00:00.000Z'
const folders = [{ id: 'in', kind: 'inbox' as const }, { id: 'sent', kind: 'sent' as const }, { id: 'bin', kind: 'trash' as const }]
const msg = (id: string, threadId: string, from: string, to: string, date: string, folder = from === ME ? 'sent' : 'in'): Message => ({
  id, accountId: 'a', threadId, providerId: id, folderIds: [folder], from: { address: from }, to: [{ address: to }], cc: [], subject: `S ${threadId}`, date,
  headers: {}, textBody: 'x', attachments: [], flags: { read: true, starred: false, draft: false },
})
const view = (messages: Message[], afterDays = 4) => unansweredMail(messages, { folders, ownAddresses: [ME], afterDays, now })
const waiting = (threadId: string): ScoredTodo => ({ id: `todo:wait:${threadId}`, threadId, title: 't', origin: 'triage', status: 'open', group: 'schedule', reason: 'r', createdAt: now, kind: 'waiting', priorityScore: 40, urgencyScore: 20, corrected: false })

describe('unanswered mail', () => {
  const mine = msg('1', 't1', ME, 'ada@example.com', '2026-11-10T00:00:00.000Z')
  it('is due once the chosen time has passed, and not before', () => {
    expect(view([mine]).due.map((u) => u.threadId)).toEqual(['t1'])
    expect(view([mine], 14).due).toEqual([])
    expect(view([mine], 14).notDue.has('t1')).toBe(true)
  })
  it('an answer, mail only to oneself, deleted mail and very old mail are not due', () => {
    expect(view([mine, msg('2', 't1', 'ada@example.com', ME, '2026-11-11T00:00:00.000Z')]).due).toEqual([])
    expect(view([msg('3', 't3', ME, ME, '2026-11-01T00:00:00.000Z')]).due).toEqual([])
    expect(view([msg('4', 't4', ME, 'a@x.com', '2026-11-01T00:00:00.000Z', 'bin')]).due).toEqual([])
    expect(view([msg('5', 't5', ME, 'a@x.com', '2026-01-01T00:00:00.000Z')]).due).toEqual([])
  })
  it('joins the list, holds back a waiting item until it is time, and honours "no reply needed" and a review', () => {
    expect(withFollowUps([], view([mine]), { now })[0]).toMatchObject({ kind: 'waiting', group: 'schedule', sentAt: mine.date, reason: 'You wrote 10 days ago and have no answer.' })
    expect(withFollowUps([waiting('t1')], view([mine]), { now })).toHaveLength(1)
    expect(withFollowUps([waiting('t1')], view([mine], 14), { now })).toEqual([])
    expect(withFollowUps([waiting('elsewhere')], view([mine], 14), { now })).toHaveLength(1)
    const no = { threadId: 't1', kind: 'no_reply_needed' as const, at: '2026-11-12T00:00:00.000Z' }
    expect(withFollowUps([], view([mine]), { now, corrections: [no] })).toEqual([])
    // A newer message of the owner's starts the wait again.
    expect(withFollowUps([], view([msg('6', 't1', ME, 'ada@example.com', '2026-11-13T00:00:00.000Z')]), { now, corrections: [no] })).toHaveLength(1)
    expect(withFollowUps([], view([mine]), { now, notWaiting: new Set(['t1']) })).toEqual([])
  })
})
