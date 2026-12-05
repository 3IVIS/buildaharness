import { describe, expect, it } from 'vitest'
import { attachSourceToRange, type AttachPorts } from './text-source-attach'

interface S { id: string; span: { start: number; end: number } }
interface C { id: string; start: number; end: number; status: string }
interface L { id: string; claim: string; source: string; origin: string }
type R = { sections: S[]; claims: C[]; links: L[] }

const ports = (sourceId: string): AttachPorts<C, L, R> => ({
  claimsIn: (claims, r) => claims.filter((c) => c.start < r.end && c.end > r.start),
  newClaim: (rec, sectionId, u) => ({ id: `k${rec.claims.length + 1}`, start: u.start, end: u.end, status: `attached@${sectionId}` }),
  newLink: (rec, claimId) => ({ id: `lk${rec.links.length + 1}`, claim: claimId, source: sourceId, origin: 'drawn' }),
  isSupportOf: (l, id) => l.claim === id && l.source === sourceId,
  linkId: (l) => l.id,
  isProposed: (l) => l.origin === 'proposed',
  asDrawn: (l) => ({ ...l, origin: 'drawn' }),
  withSource: (c) => (c.status === 'none' ? { ...c, status: 'attached' } : c),
  claimId: (c) => c.id,
  noSection: 'no section',
})
const rec = (over: Partial<R> = {}): R => ({ sections: [{ id: 's1', span: { start: 0, end: 50 } }], claims: [], links: [], ...over })

describe('attach a source to a stretch of text', () => {
  it('makes a claim for a stretch with none, in its section, and links it', () => {
    const r = attachSourceToRange(rec(), { start: 5, end: 10, quote: 'abcde' }, ports('src1'))
    expect(r).toMatchObject({ ok: true, claimIds: ['k1'], createdClaim: true })
    expect(r.ok && r.record.claims).toEqual([{ id: 'k1', start: 5, end: 10, status: 'attached@s1' }])
    expect(r.ok && r.record.links).toEqual([{ id: 'lk1', claim: 'k1', source: 'src1', origin: 'drawn' }])
  })
  it('refuses a stretch outside every section', () => {
    expect(attachSourceToRange(rec(), { start: 90, end: 95, quote: 'x' }, ports('src1'))).toEqual({ ok: false, reason: 'no section' })
  })
  it('links the claims there, marks a claim with no source, keeps a drawn link and draws a proposed one', () => {
    const record = rec({
      claims: [{ id: 'k1', start: 0, end: 10, status: 'none' }, { id: 'k2', start: 5, end: 12, status: 'none' }, { id: 'k3', start: 0, end: 20, status: 'none' }],
      links: [{ id: 'lk1', claim: 'k2', source: 'src1', origin: 'proposed' }, { id: 'lk2', claim: 'k3', source: 'src1', origin: 'confirmed' }],
    })
    const r = attachSourceToRange(record, { start: 4, end: 8, quote: 'q' }, ports('src1'))
    expect(r.ok && r.claimIds).toEqual(['k1', 'k2', 'k3'])
    expect(r.ok && r.createdClaim).toBe(false)
    expect(r.ok && r.record.links.map((l) => `${l.id}:${l.origin}`)).toEqual(['lk1:drawn', 'lk2:confirmed', 'lk3:drawn'])
    expect(r.ok && r.record.claims.find((c) => c.id === 'k1')?.status).toBe('attached')
    expect(r.ok && r.record.claims.find((c) => c.id === 'k2')?.status).toBe('none')
  })
})
