import { describe, expect, it } from 'vitest'
import { clampConfidence, drawLink, nextLinkId, proposedLink, wouldCycle, type GraphLink } from './link-graph'

const L = (id: string, from: string, to: string, kind = 'rests_on', origin = 'drawn'): GraphLink => ({ id, kind, from: { type: 's', id: from }, to: { type: 's', id: to }, origin })
const MESSAGES = { self: 'self', ends: 'ends', exists: 'exists', cycle: 'cycle' }
const base = { type: 's', now: 'T', exists: (id: string) => ['a', 'b', 'c'].includes(id), acyclic: 'rests_on', messages: MESSAGES, make: (b: GraphLink) => b }

describe('link graph', () => {
  it('clamps a confidence and drops a non-number', () => {
    expect(clampConfidence(2)).toBe(1)
    expect(clampConfidence(-1)).toBe(0)
    expect(clampConfidence(0.4)).toBe(0.4)
    expect(clampConfidence('0.4')).toBeUndefined()
  })
  it('numbers links past the first free id', () => {
    expect(nextLinkId([])).toBe('lk1')
    expect(nextLinkId([{ id: 'lk2' }])).toBe('lk3')
    expect(nextLinkId([{ id: 'lk1' }, { id: 'lk3' }])).toBe('lk4')
  })
  it('finds a circle through others, of one kind only', () => {
    const links = [L('1', 'a', 'b'), L('2', 'b', 'c'), L('3', 'c', 'a', 'repeats')]
    expect(wouldCycle(links, 'rests_on', 's', 'c', 'a')).toBe(true)
    expect(wouldCycle(links, 'rests_on', 's', 'a', 'c')).toBe(false)
    expect(wouldCycle(links, 'rests_on', 'x', 'c', 'a')).toBe(false)
  })
  it('draws a link, refuses self, unknown, duplicate and circle, confirms a proposal', () => {
    expect(drawLink([], { ...base, from: 'a', to: 'a', kind: 'rests_on' })).toEqual({ ok: false, reason: 'self' })
    expect(drawLink([], { ...base, from: 'a', to: 'z', kind: 'rests_on' })).toEqual({ ok: false, reason: 'ends' })
    expect(drawLink([L('lk1', 'a', 'b')], { ...base, from: 'a', to: 'b', kind: 'rests_on' })).toEqual({ ok: false, reason: 'exists' })
    expect(drawLink([L('lk1', 'a', 'b')], { ...base, from: 'b', to: 'a', kind: 'rests_on' })).toEqual({ ok: false, reason: 'cycle' })
    const ok = drawLink([L('lk1', 'a', 'b')], { ...base, from: 'b', to: 'a', kind: 'repeats' })
    expect(ok).toEqual({ ok: true, link: { id: 'lk2', from: { type: 's', id: 'b' }, to: { type: 's', id: 'a' }, kind: 'repeats', origin: 'drawn', at: 'T' }, links: expect.any(Array) })
    const confirmed = drawLink([L('lk1', 'a', 'b', 'rests_on', 'proposed')], { ...base, from: 'a', to: 'b', kind: 'rests_on' })
    expect(confirmed.ok && confirmed.link.origin).toBe('confirmed')
    expect(confirmed.ok && confirmed.links).toHaveLength(1)
  })
  it('builds a proposed link', () => {
    const link = proposedLink([{ id: 'lk1' }], { from: { type: 's', id: 'a' }, to: { type: 's', id: 'b' }, kind: 'repeats', confidence: 3, reason: 'why', now: 'T', make: (b) => b })
    expect(link).toEqual({ id: 'lk2', from: { type: 's', id: 'a' }, to: { type: 's', id: 'b' }, kind: 'repeats', origin: 'proposed', confidence: 1, reason: 'why', at: 'T' })
  })
})
