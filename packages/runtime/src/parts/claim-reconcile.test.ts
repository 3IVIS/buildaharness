import { describe, it, expect } from 'vitest'
import { batchSections, dropLinksToMissing, readModelClaims, reconcileModelClaims, type StoredClaim } from './claim-reconcile'

interface C extends StoredClaim {
  author?: string
}
const sections = [
  { id: 's1', span: { start: 0, end: 20 } },
  { id: 's2', span: { start: 20, end: 60 } },
]
const markdown = 'Intro sentence one. Second part has a fact: 42 apples. Another claim here.'
const hooks = {
  editText: (c: C, quote: string): C => ({ ...c, quote, author: 'mixed' }),
  create: (m: { id: string; section: { id: string }; quote: string; position: number; kind: string }): C => ({ id: m.id, sectionId: m.section.id, quote: m.quote, position: m.position, kind: m.kind, confirmed: false }),
}
const stored = (o: Partial<C> & { id: string; quote: string }): C => ({ sectionId: 's2', position: markdown.indexOf(o.quote), kind: 'factual', confirmed: false, ...o })
const run = (claims: C[], modelClaims: Parameters<typeof reconcileModelClaims>[0]['modelClaims']) => reconcileModelClaims<C, (typeof sections)[number]>({ markdown, sections, claims, modelClaims }, hooks)

describe('readModelClaims', () => {
  it('reads a list, skips entries without a quote, and defaults an unknown kind', () => {
    expect(readModelClaims({ claims: [{ quote: 'a', kind: 'opinion', matchesId: 'k1', sure: true }, { quote: ' ' }, { quote: 'b', kind: 'weird' }] }, ['factual', 'opinion'], 'factual')).toEqual([
      { quote: 'a', kind: 'opinion', matchesId: 'k1', sure: true },
      { quote: 'b', kind: 'factual', matchesId: null, sure: false },
    ])
    expect(readModelClaims({}, ['factual'], 'factual')).toBeUndefined()
    expect(readModelClaims(null, ['factual'], 'factual')).toBeUndefined()
  })
})

describe('batchSections', () => {
  it('groups by size, puts a large section alone and leaves out groups with no text', () => {
    const secs = [{ span: { start: 0, end: 5 } }, { span: { start: 5, end: 10 } }, { span: { start: 10, end: 40 } }, { span: { start: 40, end: 45 } }]
    expect(batchSections(secs, 'x'.repeat(45), 12)).toEqual([[secs[0], secs[1]], [secs[2]], [secs[3]]])
    expect(batchSections(secs.slice(0, 1), '     ', 12)).toEqual([])
  })
})

describe('reconcileModelClaims', () => {
  it('creates a new claim with a fresh id in its section', () => {
    const r = run([], [{ quote: '42 apples', kind: 'factual', matchesId: null, sure: false }])
    expect(r.added).toEqual(['k1'])
    expect(r.claims[0]).toMatchObject({ id: 'k1', sectionId: 's2', position: markdown.indexOf('42 apples') })
  })
  it('keeps the id on a sure match and edits changed wording through the hook', () => {
    const r = run([stored({ id: 'k1', quote: '42 apples', needsRecheck: true })], [{ quote: '42 apples.', kind: 'factual', matchesId: 'k1', sure: true }])
    expect(r.matched).toEqual(['k1'])
    expect(r.claims[0]).toMatchObject({ id: 'k1', quote: '42 apples.', author: 'mixed', needsRecheck: undefined })
  })
  it('marks an unsure match for a check', () => {
    const r = run([stored({ id: 'k1', quote: '42 apples' })], [{ quote: '42 apples', kind: 'factual', matchesId: 'k1', sure: false }])
    expect(r.flagged).toEqual(['k1'])
    expect(r.claims[0].needsRecheck).toBe(true)
  })
  it('never changes the kind of a confirmed claim', () => {
    const r = run([stored({ id: 'k1', quote: '42 apples', confirmed: true })], [{ quote: '42 apples', kind: 'opinion', matchesId: 'k1', sure: true }])
    expect(r.claims[0].kind).toBe('factual')
  })
  it('keeps a confirmed claim that is gone and drops an unconfirmed one, reporting both', () => {
    const r = run([stored({ id: 'k1', quote: 'gone one', confirmed: true, position: 3 }), stored({ id: 'k2', quote: 'gone two', position: 4 })], [])
    expect(r.claims.map((c) => c.id)).toEqual(['k1'])
    expect(r.flagged).toEqual(['k1'])
    expect(r.removed.map((c) => c.id)).toEqual(['k2'])
  })
  it('reports a quote that is not in the text and ignores an overlapping one', () => {
    const r = run([], [{ quote: 'not there', kind: 'factual', matchesId: null, sure: false }, { quote: 'a fact: 42 apples.', kind: 'factual', matchesId: null, sure: false }, { quote: '42 apples', kind: 'factual', matchesId: null, sure: false }])
    expect(r.unanchored).toEqual(['not there'])
    expect(r.added).toEqual(['k1'])
  })
})

describe('dropLinksToMissing', () => {
  const link = (from: [string, string], to: [string, string]) => ({ from: { type: from[0], id: from[1] }, to: { type: to[0], id: to[1] } })
  it('drops links that end at a missing record of the type, keeping the same object when none go', () => {
    const meta = { links: [link(['claim', 'k1'], ['source', 'x']), link(['claim', 'k2'], ['source', 'x'])] }
    const next = dropLinksToMissing(meta, 'claim', ['k1'])
    expect(next.links).toHaveLength(1)
    expect(dropLinksToMissing(meta, 'claim', ['k1', 'k2'])).toBe(meta)
  })
})
