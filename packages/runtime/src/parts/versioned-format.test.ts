import { describe, it, expect } from 'vitest'
import { defineFormat } from './versioned-format'

interface Doc { formatVersion: number; name: string; tags: string[] }
const schema = {
  safeParse: (raw: unknown) => {
    const r = raw as Partial<Doc>
    if (typeof r.name !== 'string') return { success: false as const, error: { issues: [{ path: ['name'], message: 'Required' }] } }
    return { success: true as const, data: { formatVersion: r.formatVersion as number, name: r.name, tags: r.tags ?? [] } }
  },
}
const format = defineFormat<Doc>({
  name: 'doc', current: 3, schema,
  steps: {
    1: (r) => ({ ...r, name: r.title }),
    2: (r) => ({ ...r, tags: [] }),
  },
})

describe('versioned_format', () => {
  it('upgrades step by step, in order, and says it migrated', () => {
    const r = format.read({ formatVersion: 1, title: 'A', extra: 1 })
    expect(r).toEqual({ ok: true, from: 1, migrated: true, value: { formatVersion: 3, name: 'A', tags: [], title: 'A', extra: 1 } })
  })
  it('reads the current version without migrating, keeping unknown fields', () => {
    const r = format.read({ formatVersion: 3, name: 'A', tags: ['x'], future: { a: 1 } })
    expect(r).toMatchObject({ ok: true, migrated: false, value: { future: { a: 1 }, tags: ['x'] } })
  })
  it('refuses a newer version with a reason that says to update', () => {
    const r = format.read({ formatVersion: 4, name: 'A' })
    expect(r).toMatchObject({ ok: false, code: 'newer' })
    expect((r as { reason: string }).reason).toMatch(/Update the app/)
  })
  it('refuses non-objects, a missing version and damaged data, naming the field', () => {
    expect(format.read('x')).toMatchObject({ ok: false, code: 'not_object' })
    expect(format.read({ name: 'A' })).toMatchObject({ ok: false, code: 'no_version' })
    expect(format.read({ formatVersion: 3 })).toMatchObject({ ok: false, code: 'damaged', reason: expect.stringContaining('name') })
  })
  it('refuses an older version it has no step for, unless told to accept it', () => {
    expect(format.read({ formatVersion: 0, name: 'A' })).toMatchObject({ ok: false, code: 'missing_step' })
    const lax = defineFormat<Doc>({ name: 'doc', current: 3, schema, olderWithoutStep: 'accept' })
    expect(lax.read({ formatVersion: 0, name: 'A' })).toMatchObject({ ok: true, value: { formatVersion: 0 } })
  })
  it('reports a throwing step instead of throwing, and does not touch the input', () => {
    const f = defineFormat({ name: 'doc', current: 2, steps: { 1: () => { throw new Error('boom') } } })
    const input = { formatVersion: 1 }
    expect(f.read(input)).toMatchObject({ ok: false, code: 'step_failed', reason: expect.stringContaining('boom') })
    expect(input).toEqual({ formatVersion: 1 })
  })
  it('runs settle repairs after the check, and reading its own output changes nothing (idempotent)', () => {
    const f = defineFormat<Doc>({ name: 'doc', current: 1, schema, settle: [(d) => ({ ...d, name: d.name.replace(/^old-/, '') })], keepUnknown: false })
    const once = f.read({ formatVersion: 1, name: 'old-A', junk: 1 })
    expect(once).toMatchObject({ ok: true, value: { name: 'A' } })
    expect((once as { value: object }).value).not.toHaveProperty('junk')
    const twice = f.read(f.write((once as { value: Doc }).value))
    expect(twice).toEqual({ ...(once as object), from: 1, migrated: false })
  })
  it('writes plain JSON stamped with the current version', () => {
    expect(format.write({ formatVersion: 1, name: 'A', tags: [] })).toEqual({ formatVersion: 3, name: 'A', tags: [] })
  })
})
