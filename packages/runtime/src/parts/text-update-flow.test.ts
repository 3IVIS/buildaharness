import { describe, expect, it } from 'vitest'
import { editSummary, extractAndCheckFlow } from './text-update-flow'

describe('editSummary', () => {
  it('names each changed section with how it read before and after', () => {
    const old = new Map([['a', { id: 'a', heading: 'Old' }]])
    const now = [{ id: 'a', heading: 'A' }, { id: 'b', heading: 'B' }]
    expect(editSummary(['a', 'b'], old, now, (o) => `was ${o.id}`, (n) => `is ${n.id}`)).toBe('Section "A". Before: was a After: is a\nSection "B". Before: (new section) After: is b')
  })
})

describe('extractAndCheckFlow', () => {
  type Meta = { claims: string[]; log: string[] }
  const ports = (status: string) => ({
    extract: async (_m: Meta) => ({ status, added: ['c1'], matched: ['c2', 'gone'] }),
    applyExtraction: (m: Meta): Meta => ({ ...m, claims: ['c1', 'c2'], log: [...m.log, 'applied'] }),
    claimOf: (m: Meta, id: string) => (m.claims.includes(id) ? { id, checked: id === 'c2' } : undefined),
    needsCheck: (c: { checked: boolean }) => !c.checked,
    check: async (m: Meta, id: string) => ({ meta: { ...m, log: [...m.log, `check ${id}`] }, status: 'ok' }),
    consistency: async (m: Meta) => ({ meta: { ...m, log: [...m.log, 'consistent'] } }),
  })
  it('extracts, checks only claims that need it, then checks consistency', async () => {
    const r = await extractAndCheckFlow<Meta, { id: string; checked: boolean }, ReturnType<typeof Object>, { meta: Meta; status: string }, { meta: Meta }>({ claims: [], log: [] }, ports('extracted') as never)
    expect(r.meta.log).toEqual(['applied', 'check c1', 'consistent'])
    expect(r.autoChecks).toEqual([{ claimId: 'c1', status: 'ok' }])
    expect(r.consistency).toBeDefined()
  })
  it('a failed extraction leaves the metadata and skips consistency', async () => {
    const r = await extractAndCheckFlow<Meta, { id: string; checked: boolean }, ReturnType<typeof Object>, { meta: Meta; status: string }, { meta: Meta }>({ claims: [], log: [] }, ports('failed') as never)
    expect(r.meta).toEqual({ claims: [], log: [] })
    expect(r.consistency).toBeUndefined()
  })
})
