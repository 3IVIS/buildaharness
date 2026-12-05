import { describe, it, expect } from 'vitest'
import { acceptProposal, editProposal, expireProposals, proposalFingerprint, proposeReplacement, refreshProposals, rejectProposal, type Proposal } from './anchored-proposals'

const TEXT = 'The p99 was 18 ms. It is quick. Memory use is 40 MB.\n'
const propose = (list: Proposal[], quote: string, replacement: string, text = TEXT) => {
  const r = proposeReplacement(list, text, { quote, replacement, idPrefix: 'p', make: (b) => b })
  if (!r.ok) throw new Error(r.reason)
  return r.list
}

describe('anchored proposals', () => {
  it('records a pending proposal and leaves the text alone; refuses a missing or empty quote', () => {
    const list = propose([], '18 ms', '41 ms')
    expect(list[0]).toMatchObject({ id: 'p1', state: 'pending', span: { start: 12, end: 17, quote: '18 ms' } })
    expect(proposeReplacement(list, TEXT, { quote: 'nope', replacement: 'x', idPrefix: 'p', make: (b) => b })).toMatchObject({ ok: false, status: 'invalid' })
    expect(proposeReplacement(list, TEXT, { quote: '', replacement: 'x', idPrefix: 'p', make: (b) => b })).toMatchObject({ ok: false })
    expect(proposeReplacement(list, 'a a', { quote: 'a', from: 1, replacement: 'x', idPrefix: 'p', make: (b) => b })).toMatchObject({ ok: true, proposal: { span: { start: 2 } } })
  })

  it('ids skip ones in use', () => {
    const list = propose([{ id: 'p2', span: { start: 0, end: 1, quote: 'T' }, replacement: 'x', state: 'rejected' }], '18 ms', '41 ms')
    expect(list[1].id).toBe('p3')
  })

  it('accepts once, shifts later ones, stales overlapping ones', () => {
    let list = propose([], '18 ms', '41 ms')
    list = propose(list, '40 MB', '41 MB')
    const r = acceptProposal(list, TEXT, 'p1')
    expect(r.ok && r.text).toBe('The p99 was 41 ms. It is quick. Memory use is 40 MB.\n')
    if (!r.ok) return
    expect(r.at).toBe(12)
    expect(r.text.slice(r.list[1].span.start, r.list[1].span.end)).toBe('40 MB')
    expect(acceptProposal(r.list, r.text, 'p1')).toMatchObject({ ok: false, status: 'not_pending' })
    let o = propose([], 'p99 was 18 ms', 'p99 was 41 ms')
    o = propose(o, '18 ms', '19 ms')
    const second = acceptProposal(o, TEXT, 'p1')
    expect(second.ok && second.list[1].state).toBe('stale')
  })

  it('an edited accept in two steps: edit, then accept as it stands; an edit as written is a plain accept', () => {
    const list = propose([], '18 ms', '41 ms')
    const edited = editProposal(list, 'p1', '41 milliseconds')
    expect(edited.ok && edited.list[0].replacement).toBe('41 milliseconds')
    if (!edited.ok) return
    expect(acceptProposal(edited.list, TEXT, 'p1')).toMatchObject({ ok: true, accepted: { state: 'accepted' } })
    expect(acceptProposal(list, TEXT, 'p1', '42 ms')).toMatchObject({ ok: true, accepted: { state: 'edited_accepted' } })
    expect(acceptProposal(list, TEXT, 'p1', '41 ms')).toMatchObject({ ok: true, accepted: { state: 'accepted' } })
    expect(editProposal(list, 'zz', 'x')).toMatchObject({ ok: false, status: 'unknown' })
  })

  it('cannot be accepted when the text changed; refresh stales it or follows it', () => {
    const list = propose([], '18 ms', '41 ms')
    const changed = TEXT.replace('18 ms', '20 ms')
    expect(acceptProposal(list, changed, 'p1')).toMatchObject({ ok: false, status: 'stale' })
    expect(refreshProposals(list, changed)[0].state).toBe('stale')
    const moved = 'Intro.\n' + TEXT
    const f = refreshProposals(list, moved)[0]
    expect(moved.slice(f.span.start, f.span.end)).toBe('18 ms')
  })

  it('rejects once and not unknown or finished ones', () => {
    const list = propose([], '18 ms', '41 ms')
    const r = rejectProposal(list, 'p1')
    expect(r.ok && r.list[0].state).toBe('rejected')
    expect(rejectProposal(r.ok ? r.list : list, 'p1')).toMatchObject({ ok: false, status: 'not_pending' })
    expect(rejectProposal(list, 'x')).toMatchObject({ ok: false, status: 'unknown' })
  })

  it('expires old pending ones, keeping them', () => {
    const list = [{ ...propose([], '18 ms', '41 ms')[0], createdAt: '2026-01-01T00:00:00Z' }]
    const created = (p: Proposal) => (p as { createdAt?: string }).createdAt
    expect(expireProposals(list, Date.parse('2026-01-02T00:00:00Z'), 3600_000, created)[0].state).toBe('stale')
    expect(expireProposals(list, Date.parse('2026-01-01T00:10:00Z'), 3600_000, created)[0].state).toBe('pending')
    expect(expireProposals(propose([], '18 ms', 'x'), 1e15, 1, created)[0].state).toBe('pending')
  })

  it('the fingerprint changes with the replacement and with the text at the span', async () => {
    const [p] = propose([], '18 ms', '41 ms')
    const a = await proposalFingerprint(p, TEXT)
    expect(a).toBe(await proposalFingerprint({ ...p }, TEXT))
    expect(a).not.toBe(await proposalFingerprint({ ...p, replacement: 'x' }, TEXT))
    expect(a).not.toBe(await proposalFingerprint(p, TEXT.replace('18', '19')))
  })
})
