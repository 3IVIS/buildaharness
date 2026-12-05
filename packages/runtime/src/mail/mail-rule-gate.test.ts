import { describe, it, expect } from 'vitest'
import { threadEligibility, createRuleGate, eligibleMessageIds, NO_ACTION_CATEGORIES } from './mail-rule-gate'
import { InMemoryEmailCache } from './mail-cache'
import { InMemoryTriageStore } from './mail-triage'
import type { Message, Triage } from './model'

const NOW = '2026-11-18T00:00:00.000Z'
const tri = (o: Partial<Triage> = {}): Triage => ({ threadId: 't', category: 'newsletter', needsReply: false, priority: 'low', urgency: 'none', reason: 'r', userOverridden: false, triagedAt: NOW, ...o })
const msg = (from = 'news@lists.example.net', o: Partial<Message> = {}): Message => ({
  id: 'm1', accountId: 'a', threadId: 't', providerId: 'p', folderIds: ['fld-inbox'], from: { address: from }, to: [{ address: 'owner@example.org' }], cc: [], subject: 's', date: NOW,
  headers: {}, textBody: '', attachments: [], flags: { read: false, starred: false, draft: false }, ...o,
})
const rec = { correspondents: new Set(['marta@example.com']), ownAddresses: ['owner@example.org'] }

describe('threadEligibility', () => {
  it('passes only the all-clear case', () => expect(threadEligibility([msg()], tri(), rec)).toEqual({ eligible: true }))
  it('fails closed with no triage record', () => expect(threadEligibility([msg()], undefined, rec)).toEqual({ eligible: false, reason: 'no_triage' }))
  it.each([
    [tri({ needsReply: true }), 'needs_reply'],
    [tri({ dueDate: '2026-11-20T00:00:00.000Z' }), 'deadline'],
    [tri({ category: 'invite' as Triage['category'] }), 'category'],
  ])('refuses %#', (t, reason) => expect(threadEligibility([msg()], t, rec)).toEqual({ eligible: false, reason }))
  it('refuses a thread the owner wrote in or with a correspondent', () => {
    expect(threadEligibility([msg('Owner@Example.org')], tri(), rec)).toEqual({ eligible: false, reason: 'you_wrote_in_thread' })
    expect(threadEligibility([msg('marta@example.com')], tri(), rec)).toEqual({ eligible: false, reason: 'correspondent' })
  })
  it('lists the no-action categories', () => expect([...NO_ACTION_CATEGORIES].sort()).toEqual(['newsletter', 'notification', 'promotion', 'receipt']))
})

describe('createRuleGate', () => {
  it('reads the records fresh for each check', async () => {
    const cache = new InMemoryEmailCache()
    const triage = new InMemoryTriageStore()
    const m = msg()
    await cache.upsertMessages([m])
    const gate = createRuleGate(cache, { triage, ...rec })
    expect(await gate.check(m)).toEqual({ eligible: false, reason: 'no_triage' })
    await triage.put(tri())
    expect(await gate.check(m)).toEqual({ eligible: true })
    expect([...(await eligibleMessageIds([m], gate))]).toEqual(['m1'])
  })
})
