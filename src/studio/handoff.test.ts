import { describe, expect, it } from 'vitest'
import { DESIGN_HANDOFF_KEY, handOffDesign, handOffFlow, takeHandedOffCases, takeHandedOffDesign, takeHandedOffFlow, withActionFlow } from './handoff'

const memory = () => {
  const m = new Map<string, string>()
  return { setItem: (k: string, v: string) => void m.set(k, v), getItem: (k: string) => m.get(k) ?? null, removeItem: (k: string) => void m.delete(k), m }
}

describe('design handoff', () => {
  it('hands a design over once', () => {
    const s = memory()
    expect(handOffDesign({ identity: { id: 'x' } }, s)).toBe(true)
    expect(takeHandedOffDesign(s)).toEqual({ identity: { id: 'x' } })
    expect(takeHandedOffDesign(s)).toBeUndefined()
  })
  it('ignores what is not a design object, and storage that fails', () => {
    const s = memory()
    s.setItem(DESIGN_HANDOFF_KEY, '[1,2]')
    expect(takeHandedOffDesign(s)).toBeUndefined()
    s.setItem(DESIGN_HANDOFF_KEY, 'not json')
    expect(takeHandedOffDesign(s)).toBeUndefined()
    expect(handOffDesign({}, { setItem: () => { throw new Error('full') } })).toBe(false)
  })
})

describe('the cases that travel with a design', () => {
  it('are kept with the design, read once, and ignored when malformed', () => {
    const store = new Map<string, string>()
    const storage = { setItem: (k: string, v: string) => void store.set(k, v), getItem: (k: string) => store.get(k) ?? null, removeItem: (k: string) => void store.delete(k) }
    expect(handOffDesign({ a: 1 }, storage, [{ name: 'a.json', text: '{}' }])).toBe(true)
    expect(takeHandedOffCases(storage)).toEqual([{ name: 'a.json', text: '{}' }])
    expect(takeHandedOffCases(storage)).toEqual([])
    storage.setItem('bah.design-handoff-cases', '[{"name":1}]')
    expect(takeHandedOffCases(storage)).toEqual([])
  })
})

describe('one action\'s flow, sent to the canvas and back', () => {
  const design = { identity: { id: 'x' }, actions: { review: { description: 'd', flow: { id: 'old' } }, list: { flow: { id: 'l' } } } }
  it('hands a flow over once, with its design and cases', () => {
    const s = memory()
    expect(handOffFlow({ action: 'review', flow: { id: 'old' }, design, cases: [{ name: 'a.json', text: '{}' }] }, s)).toBe(true)
    const got = takeHandedOffFlow(s)
    expect(got?.action).toBe('review')
    expect(got?.cases).toHaveLength(1)
    expect(takeHandedOffFlow(s)).toBeUndefined()
  })
  it('ignores a handoff that is not a flow with a design', () => {
    const s = memory()
    s.setItem('bah.canvas-handoff', JSON.stringify({ action: 'review' }))
    expect(takeHandedOffFlow(s)).toBeUndefined()
    s.setItem('bah.canvas-handoff', 'not json')
    expect(takeHandedOffFlow(s)).toBeUndefined()
  })
  it('replaces one action\'s flow and leaves the rest of the design as it was', () => {
    const next = withActionFlow(design, 'review', { id: 'new' }) as typeof design
    expect(next.actions.review).toEqual({ description: 'd', flow: { id: 'new' } })
    expect(next.actions.list).toEqual(design.actions.list)
    expect(next.identity).toEqual(design.identity)
    expect(design.actions.review.flow).toEqual({ id: 'old' })
  })
})
