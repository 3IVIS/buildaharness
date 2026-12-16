import { describe, expect, it } from 'vitest'
import { DESIGN_HANDOFF_KEY, handOffDesign, takeHandedOffDesign } from './handoff'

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
