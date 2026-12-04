import { describe, expect, it } from 'vitest'
import { applyImpact, applySourceImpacts, linkedItemIds, openingOf, type ImpactPorts } from './impact-resolution'
import type { GraphLink } from './link-graph'

interface M { flags: string[]; links: string[] }
const ports = (refuse: string[] = []): ImpactPorts<M, string> => ({
  itemExists: (id) => ['a', 'b', 'c'].includes(id),
  flag: (m, id, reason) => (refuse.includes(id) ? { ok: false, reason: `refused ${id}` } : { ok: true, meta: { ...m, flags: [...m.flags, `${id}:${reason}`] } }),
  linkExists: (m, kind, from, to) => m.links.includes(`${kind}:${from}>${to}`),
  addLink: (m, l) => ({ meta: { ...m, links: [...m.links, `${l.kind}:${l.from}>${l.to}`] }, link: `${l.kind}:${l.from}>${l.to}` }),
  linkKind: (raw) => (raw === 'repeats' ? 'repeats' : 'rests_on'),
  words: { defaultReason: (r) => (typeof r === 'string' && r.trim() ? r.trim() : 'default'), missingItem: (id) => `no ${id}`, missingLinkEnd: (f, t) => `bad ${f}>${t}` },
})

describe('impact resolution', () => {
  it('cuts an opening and says how much was left out', () => {
    expect(openingOf('  short ', 10)).toBe('short')
    expect(openingOf('abcdefghij', 4)).toBe('abcd… [6 more characters not shown]')
  })
  it('finds the items linked to the changed ones in either direction', () => {
    const l = (kind: string, from: string, to: string, type = 's'): GraphLink => ({ id: 'x', kind, from: { type, id: from }, to: { type, id: to }, origin: 'drawn' })
    const got = linkedItemIds([l('rests_on', 'a', 'b'), l('repeats', 'c', 'a'), l('other', 'a', 'd'), l('rests_on', 'e', 'a', 'claim')], ['rests_on', 'repeats'], 's', ['a'])
    expect([...got].sort()).toEqual(['b', 'c'])
  })
  it('flags affected items, skips unknown, changed, repeated and refused ones', () => {
    const r = applyImpact({ flags: [], links: [] }, { affected: [{ sectionId: 'a', reason: ' why ' }, { sectionId: 'z' }, { sectionId: 'b' }, { sectionId: 'b' }, { sectionId: 'c', reason: 'x' }] }, ['b'], ports(['c']))
    expect(r.flagged).toEqual([{ sectionId: 'a', reason: 'why' }])
    expect(r.meta.flags).toEqual(['a:why'])
    expect(r.skipped).toEqual(['no z', 'refused c'])
  })
  it('adds a new link once and skips bad ends and existing ones', () => {
    const r = applyImpact({ flags: [], links: ['rests_on:a>c'] }, { affected: [], newLinks: [{ from: 'a', to: 'b', kind: 'repeats', confidence: 1 }, { from: 'a', to: 'b', kind: 'repeats' }, { from: 'a', to: 'c' }, { from: 'a', to: 'a' }, { from: 'a', to: 'q' }] }, [], ports())
    expect(r.proposedLinks).toEqual(['repeats:a>b'])
    expect(r.skipped).toEqual(['bad a>a', 'bad a>q'])
  })
  it('applies source impacts only to the claims that cite the source', () => {
    const log: string[] = []
    const r = applySourceImpacts('m', [{ claimId: 'k1', impact: 'recheck', reason: 'r' }, { claimId: 'k2', impact: 'likely_wrong', reason: 'w' }, { claimId: 'k9', impact: 'recheck' }, { claimId: 'k1', impact: 'weird' }, { claimId: 'k1', impact: 'none' }], {
      claimIds: ['k1', 'k2'], recheck: (m, id) => { log.push(`re:${id}`); return m }, flagSection: (m, id, reason) => { log.push(`flag:${id}:${reason}`); return m },
    })
    expect(r.impacts).toEqual([{ claimId: 'k1', impact: 'recheck', reason: 'r' }, { claimId: 'k2', impact: 'likely_wrong', reason: 'w' }, { claimId: 'k1', impact: 'none', reason: '' }])
    expect(log).toEqual(['re:k1', 're:k2', 'flag:k2:w'])
  })
})
