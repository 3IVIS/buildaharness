import { describe, it, expect } from 'vitest'
import { confirmLinkRule, findDanglingReferences, removeLinkRule, reviewTransition, type LinkRule, type ReviewRule } from './record-rules'

const rule: LinkRule = { protectedOrigins: ['confirmed', 'drawn'], messages: { missing: (id) => `No link ${id}.`, protectedLink: 'protected', notOwner: 'owner only' } }
const meta = { links: [{ id: 'a', origin: 'proposed' }, { id: 'b', origin: 'drawn' }] }

describe('link rules', () => {
  it('a protected link goes only for the owner', () => {
    expect(removeLinkRule(meta, 'b', false, rule)).toEqual({ ok: false, reason: 'protected' })
    expect(removeLinkRule(meta, 'b', true, rule)).toEqual({ ok: true, meta: { links: [meta.links[0]] } })
    expect(removeLinkRule(meta, 'a', false, rule)).toMatchObject({ ok: true })
    expect(removeLinkRule(meta, 'z', true, rule)).toEqual({ ok: false, reason: 'No link z.' })
  })
  it('only the owner confirms', () => {
    expect(confirmLinkRule(meta, 'a', false, { ...rule, confirmedOrigin: 'confirmed' })).toEqual({ ok: false, reason: 'owner only' })
    expect(confirmLinkRule(meta, 'a', true, { ...rule, confirmedOrigin: 'confirmed' })).toEqual({ ok: true, meta: { links: [{ id: 'a', origin: 'confirmed' }, meta.links[1]] } })
    expect(confirmLinkRule(meta, 'z', true, { ...rule, confirmedOrigin: 'confirmed' })).toEqual({ ok: false, reason: 'No link z.' })
  })
  it('does not change its input', () => {
    removeLinkRule(meta, 'a', true, rule)
    expect(meta.links).toHaveLength(2)
  })
})

describe('reviewTransition', () => {
  type St = 'clean' | 'needs_review' | 'held'
  const r: ReviewRule<St> = { flagged: 'needs_review', cleared: 'clean', flaggers: ['resolver'], owner: 'writer', messages: { flagNotAllowed: 'flag', clearNotAllowed: 'clear', leaveFlaggedNotAllowed: 'leave' } }
  it('a model may flag but never clear', () => {
    expect(reviewTransition<St>('clean', 'needs_review', 'resolver', r)).toEqual({ ok: true })
    expect(reviewTransition<St>('clean', 'needs_review', 'editor', r)).toEqual({ ok: false, reason: 'flag' })
    expect(reviewTransition<St>('needs_review', 'clean', 'resolver', r)).toEqual({ ok: false, reason: 'clear' })
    expect(reviewTransition<St>('needs_review', 'held', 'resolver', r)).toEqual({ ok: false, reason: 'leave' })
    expect(reviewTransition<St>('needs_review', 'clean', 'writer', r)).toEqual({ ok: true })
  })
})

describe('findDanglingReferences', () => {
  it('reports each reference whose id is not known, in order', () => {
    const known = { section: new Set(['s1']), claim: new Set<string>() }
    expect(findDanglingReferences([
      { where: 'link l1', refs: [{ type: 'claim', id: 'k9', lead: 'refers to a' }, { type: 'section', id: 's1', lead: 'refers to a' }] },
      { where: 'section s2', refs: [{ type: 'section', id: 's7', lead: 'has a', noun: 'parent' }] },
    ], known)).toEqual([
      { where: 'link l1', message: 'refers to a claim k9 that does not exist' },
      { where: 'section s2', message: 'has a parent s7 that does not exist' },
    ])
  })
})
