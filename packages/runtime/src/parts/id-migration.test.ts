import { describe, expect, it } from 'vitest'
import { migrateIds, type IdMigrationRule } from './id-migration'

const rule: IdMigrationRule = {
  list: 'comments',
  prefix: 'wc',
  make: (n, id) => `wc${n}@${id}`,
  follow: [{ list: 'comments', field: 'conflictsWith' }, { list: 'suggestions', field: 'commentIds' }],
}

describe('migrateIds', () => {
  const meta = { id: 'a-1', comments: [{ id: 'wc1', conflictsWith: ['wc2'], text: 'x' }, { id: 'wc2', conflictsWith: [] }], suggestions: [{ id: 's', commentIds: ['wc1'] }, { id: 't' }] }

  it('gives the old ids the new form and follows every reference, keeping the order of keys', () => {
    const out = migrateIds(meta, rule)
    expect(out.comments.map((c) => c.id)).toEqual(['wc1@a-1', 'wc2@a-1'])
    expect(out.comments[0]).toEqual({ id: 'wc1@a-1', conflictsWith: ['wc2@a-1'], text: 'x' })
    expect(Object.keys(out.comments[0]!)).toEqual(['id', 'conflictsWith', 'text'])
    expect(out.suggestions).toEqual([{ id: 's', commentIds: ['wc1@a-1'] }, { id: 't' }])
  })

  it('is safe to run again, and returns the same object when nothing is renamed', () => {
    const once = migrateIds(meta, rule)
    expect(migrateIds(once, rule)).toBe(once)
    expect(migrateIds({ id: 'a-1', comments: [] }, rule).comments).toEqual([])
  })

  it('keeps an old id whose new form is already taken, rather than merging two records', () => {
    const out = migrateIds({ id: 'a-1', comments: [{ id: 'wc1', conflictsWith: [] }, { id: 'wc1@a-1', conflictsWith: [] }] }, rule)
    expect(out.comments.map((c) => c.id)).toEqual(['wc1', 'wc1@a-1'])
  })
})
