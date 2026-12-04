import { describe, expect, it } from 'vitest'
import { claimsAfterDetach, confirmItem, editTextItem, hasSupportLink, removeItemAndRefs, updateById, withSupportLink, withoutFoundSources } from './record-list-ops'

const ST = { none: 'none', attached: 'attached' }

describe('record list operations', () => {
  it('changes only the item of the id', () => {
    const items = [{ id: 'a', n: 1 }, { id: 'b', n: 2 }]
    const next = updateById(items, 'b', (x) => ({ ...x, n: 9 }))
    expect(next[0]).toBe(items[0])
    expect(next[1].n).toBe(9)
  })

  it('edits a required and an optional text, trimming and refusing an empty required one', () => {
    const items = [{ id: 'c1', text: 'old', decision: 'keep' as string | undefined }]
    const rule = { required: 'text', optional: 'decision', missingReason: 'none', emptyReason: 'empty' } as const
    const r = editTextItem(items, 'c1', { text: '  new ', decision: ' ' }, rule)
    expect(r).toEqual({ ok: true, items: [{ id: 'c1', text: 'new', decision: undefined }] })
    expect('decision' in (r as { items: object[] }).items[0]).toBe(true)
    expect(editTextItem(items, 'c1', { text: ' ' }, rule)).toEqual({ ok: false, reason: 'empty' })
    expect(editTextItem(items, 'zz', {}, rule)).toEqual({ ok: false, reason: 'none' })
    expect(editTextItem(items, 'c1', {}, rule)).toEqual({ ok: true, items })
  })

  it('removes an item and every reference to it', () => {
    const items = [{ id: 'a', refs: ['b'] }, { id: 'b', refs: ['a'] }, { id: 'c', refs: ['a', 'b'] }]
    expect(removeItemAndRefs(items, 'b', 'refs')).toEqual([{ id: 'a', refs: [] }, { id: 'c', refs: ['a'] }])
  })

  it('confirms a claim and turns a model author into mixed', () => {
    const claims = [{ id: 'k1', kind: 'fact', author: 'model', needsRecheck: true }, { id: 'k2', kind: 'fact', author: 'model' }]
    const next = confirmItem(claims, 'k1', 'number')
    expect(next[0]).toMatchObject({ confirmed: true, kind: 'number', author: 'mixed', needsRecheck: undefined })
    expect(next[1]).toBe(claims[1])
  })

  it('adds a support link and marks a claim with no source as attached', () => {
    const claims = [{ id: 'k1', sourceStatus: 'none' }, { id: 'k2', sourceStatus: 'supported' }]
    const link = { id: 'lk1', kind: 'supported_by', from: { id: 'k2' }, to: { id: 's1' } }
    const a = withSupportLink({ claims, links: [] }, 'k1', { ...link, from: { id: 'k1' } }, ST)
    expect(a.claims[0].sourceStatus).toBe('attached')
    const b = withSupportLink({ claims, links: [] }, 'k2', link, ST)
    expect(b.claims[1].sourceStatus).toBe('supported')
    expect(hasSupportLink(b.links, 'supported_by', 'k2', 's1')).toBe(true)
    expect(hasSupportLink(b.links, 'other', 'k2', 's1')).toBe(false)
  })

  it('resets an attached claim only when no backing link is left', () => {
    const claims = [{ id: 'k1', sourceStatus: 'attached' }]
    const left = [{ id: 'l', kind: 'supported_by', from: { id: 'k1' }, to: { id: 's2' } }]
    expect(claimsAfterDetach(claims, left, 'supported_by', 'k1', ST)[0].sourceStatus).toBe('attached')
    expect(claimsAfterDetach(claims, [], 'supported_by', 'k1', ST)[0].sourceStatus).toBe('none')
  })

  it('drops found sources with their links and resets a claim left without backing', () => {
    const lists = {
      claims: [{ id: 'k1', sourceStatus: 'attached', check: 'x' as string | undefined }],
      sources: [{ id: 's1' }, { id: 's2' }],
      links: [{ to: { type: 'source', id: 's1' } }, { to: { type: 'claim', id: 's1' } }],
    }
    const all = withoutFoundSources(lists, 'k1', ['s1'], 'source', () => 0, { sourceStatus: 'none', check: undefined })
    expect(all.sources).toEqual([{ id: 's2' }])
    expect(all.links).toHaveLength(1)
    expect(all.claims[0]).toEqual({ id: 'k1', sourceStatus: 'none', check: undefined })
    const some = withoutFoundSources(lists, 'k1', ['s1'], 'source', () => 1, { sourceStatus: 'none' })
    expect(some.claims[0].sourceStatus).toBe('attached')
  })
})
