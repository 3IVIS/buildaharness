import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { defineFormat } from './versioned-format'
import { fieldsFormatSchema, validateFields, type FieldSchema } from './record-fields'

const schema: FieldSchema = {
  root: 'item',
  records: {
    item: {
      fields: {
        id: { type: 'string' },
        n: { type: 'integer', min: 0, max: 6 },
        ratio: { type: 'number', min: 0, max: 1, optional: true },
        kind: { type: 'enum', values: ['a', 'b', 'c'] },
        fixed: { type: 'literal', values: ['say_so'], optional: true },
        flag: { type: 'boolean', optional: true },
        tags: { type: 'list', of: { type: 'string' }, default: [] },
        prints: { type: 'map', of: { type: 'string' }, optional: true },
        inner: { type: 'object', ref: 'inner', optional: true },
        rows: { type: 'list', of: { type: 'object', ref: 'inner' }, optional: true },
      },
    },
    inner: { fields: { at: { type: 'string' }, voice: { type: 'string', default: '' } } },
  },
}
const zInner = z.object({ at: z.string(), voice: z.string().default('') })
const zItem = z.object({
  id: z.string(),
  n: z.number().int().min(0).max(6),
  ratio: z.number().min(0).max(1).optional(),
  kind: z.enum(['a', 'b', 'c']),
  fixed: z.literal('say_so').optional(),
  flag: z.boolean().optional(),
  tags: z.array(z.string()).default([]),
  prints: z.record(z.string(), z.string()).optional(),
  inner: zInner.optional(),
  rows: z.array(zInner).optional(),
})
const good = { id: 'x', n: 2, kind: 'a' }

describe('record_fields', () => {
  it('reads a good record as zod does, with defaults and without unknown fields', () => {
    const value = { ...good, extra: 1, inner: { at: 'now' } }
    const mine = validateFields(schema, value)
    expect(mine).toEqual({ ok: true, value: zItem.parse(value) })
    expect(JSON.stringify((mine as { value: unknown }).value)).toBe(JSON.stringify(zItem.parse(value)))
  })

  const bad: [string, unknown][] = [
    ['not an object', 'text'],
    ['an array', []],
    ['null', null],
    ['missing field', { n: 2, kind: 'a' }],
    ['string where number', { ...good, n: '2' }],
    ['float for integer', { ...good, n: 1.5 }],
    ['below min', { ...good, n: -1 }],
    ['above max', { ...good, n: 7 }],
    ['ratio above max', { ...good, ratio: 2 }],
    ['bad enum', { ...good, kind: 'z' }],
    ['enum of a number', { ...good, kind: 3 }],
    ['literal', { ...good, fixed: 'other' }],
    ['boolean as string', { ...good, flag: 'yes' }],
    ['null for optional', { ...good, flag: null }],
    ['list not a list', { ...good, tags: 'a' }],
    ['list element', { ...good, tags: ['a', 2] }],
    ['map value', { ...good, prints: { a: 'x', b: 3 } }],
    ['map not an object', { ...good, prints: [] }],
    ['nested missing', { ...good, inner: {} }],
    ['nested in a list', { ...good, rows: [{ at: 'x' }, { at: 4 }] }],
    ['nested not an object', { ...good, inner: 'x' }],
    ['not a number', { ...good, n: Number.NaN }],
    ['infinite', { ...good, ratio: Number.POSITIVE_INFINITY }],
    ['beyond the safe integers', { ...good, n: 1e20 }],
    ['missing enum', { id: 'x', n: 2 }],
  ]
  for (const [name, value] of bad) {
    it(`gives zod's first reason for: ${name}`, () => {
      const theirs = zItem.safeParse(value)
      expect(theirs.success).toBe(false)
      const first = (theirs as { error: z.ZodError }).error.issues[0]!
      const mine = validateFields(schema, value)
      expect(mine.ok).toBe(false)
      const got = (mine as { issues: { path: unknown[]; message: string }[] }).issues[0]!
      expect({ path: got.path, message: got.message }).toEqual({ path: first.path, message: first.message })
    })
  }

  it('can refuse a field it does not know, with the words of a strict zod object', () => {
    const strict: FieldSchema = { root: 'r', records: { r: { fields: { a: { type: 'string' } }, unknown: 'reject' } } }
    const theirs = z.object({ a: z.string() }).strict().safeParse({ a: 'x', b: 1, c: 2 })
    const mine = validateFields(strict, { a: 'x', b: 1, c: 2 })
    expect(mine.ok).toBe(false)
    expect((mine as { issues: { message: string }[] }).issues[0]!.message).toBe((theirs as { error: z.ZodError }).error.issues[0]!.message)
  })

  it('can keep the fields it does not know', () => {
    const keep: FieldSchema = { root: 'r', records: { r: { fields: { a: { type: 'string' } }, unknown: 'keep' } } }
    expect(validateFields(keep, { a: 'x', b: 1 })).toEqual({ ok: true, value: { a: 'x', b: 1 } })
  })

  it('works as the schema of a versioned format, with the reason defineFormat words', () => {
    const format = defineFormat({ name: 'metadata file', current: 1, schema: fieldsFormatSchema({ root: 'r', records: { r: { fields: { formatVersion: { type: 'integer' }, id: { type: 'string' } } } } }), keepUnknown: false })
    expect(format.read({ formatVersion: 1, id: 3 })).toMatchObject({ ok: false, reason: 'The metadata file is damaged at id: Invalid input: expected string, received number.' })
    expect(format.read({ formatVersion: 1 })).toMatchObject({ ok: false, reason: 'The metadata file is damaged at id: Invalid input: expected string, received undefined.' })
  })

  it('does not share a default between two reads', () => {
    const a = validateFields(schema, good) as { value: { tags: string[] } }
    a.value.tags.push('x')
    expect((validateFields(schema, good) as { value: { tags: string[] } }).value.tags).toEqual([])
  })
})
