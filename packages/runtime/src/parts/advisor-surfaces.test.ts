import { describe, it, expect } from 'vitest'
import { checkCapabilityGrant, checkSurfaceValue, findSurfaceIn, isCoreKeyAllowed, isKernelPathIn, kernelOverlapsIn, type SurfaceLike } from './advisor-surfaces'

const KERNEL = ['a/exact.ts', 'dir/', '*.test.ts']
const s = (over: Partial<SurfaceLike>): SurfaceLike => ({ id: 'x', scope: ['one'], valueSchema: { kind: 'string' }, ...over })

describe('advisor surfaces part', () => {
  it('matches exact, directory and suffix kernel patterns, with the extra list and a leading ./', () => {
    expect(isKernelPathIn(KERNEL, 'a/exact.ts')).toBe(true)
    expect(isKernelPathIn(KERNEL, './a/exact.ts')).toBe(true)
    expect(isKernelPathIn(KERNEL, 'dir/deep/f.ts')).toBe(true)
    expect(isKernelPathIn(KERNEL, 'x/y.test.ts')).toBe(true)
    expect(isKernelPathIn(KERNEL, 'a/exact.tsx')).toBe(false)
    expect(isKernelPathIn(KERNEL, 'directory/f.ts')).toBe(false)
    expect(isKernelPathIn(KERNEL, 'p/q.ts', ['p/q.ts'])).toBe(true)
    expect(isKernelPathIn(KERNEL, 'a.*/x.ts')).toBe(false) // patterns are not regular expressions
  })
  it('finds a registry entry on a kernel path', () => {
    const reg = [s({ id: 'ok', path: 'free/f.ts' }), s({ id: 'bad', path: 'dir/f.ts' }), s({ id: 'slot' })]
    expect(kernelOverlapsIn(reg, KERNEL).map((r) => r.id)).toEqual(['bad'])
    expect(findSurfaceIn(reg, 'slot')?.id).toBe('slot')
    expect(findSurfaceIn(reg, 'nope')).toBeUndefined()
  })
  it('rejects a need beyond the grant and names it', () => {
    expect(checkCapabilityGrant(s({}), ['one'])).toEqual({ ok: true })
    expect(checkCapabilityGrant(s({}), [])).toEqual({ ok: true })
    expect(checkCapabilityGrant(s({}), ['one', 'two', 'three'])).toEqual({ ok: false, reason: 'capability beyond grant for x: two, three' })
  })
  const V = (valueSchema: SurfaceLike['valueSchema'], value: unknown) => checkSurfaceValue({ valueSchema }, value)
  it('checks values against the schema', () => {
    expect(V({ kind: 'boolean' }, true)).toEqual({ ok: true })
    expect(V({ kind: 'boolean' }, 'true')).toEqual({ ok: false, reason: 'expected boolean' })
    expect(V({ kind: 'number', min: 1, max: 10 }, 5).ok).toBe(true)
    expect(V({ kind: 'number', min: 1, max: 10 }, 1).ok).toBe(true)
    expect(V({ kind: 'number', min: 1, max: 10 }, 0)).toEqual({ ok: false, reason: 'below minimum 1' })
    expect(V({ kind: 'number', min: 1, max: 10 }, 11)).toEqual({ ok: false, reason: 'above maximum 10' })
    expect(V({ kind: 'number' }, NaN)).toEqual({ ok: false, reason: 'expected finite number' })
    expect(V({ kind: 'number' }, Infinity).ok).toBe(false)
    expect(V({ kind: 'number' }, '5').ok).toBe(false)
    expect(V({ kind: 'enum', values: ['a', 'b'] }, 'a').ok).toBe(true)
    expect(V({ kind: 'enum', values: ['a', 'b'] }, 'c')).toEqual({ ok: false, reason: 'not an allowed value' })
    expect(V({ kind: 'enum' }, 'a').ok).toBe(false)
    expect(V({ kind: 'string' }, '')).toEqual({ ok: true })
    expect(V({ kind: 'string' }, 4)).toEqual({ ok: false, reason: 'expected string' })
  })
  it('allows only listed core keys', () => {
    expect(isCoreKeyAllowed(['k'], 'k')).toBe(true)
    expect(isCoreKeyAllowed(['k'], 'other')).toBe(false)
    expect(isCoreKeyAllowed([], 'k')).toBe(false)
  })
})
