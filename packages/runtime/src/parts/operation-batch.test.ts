// A neutral example: a pantry shelf of jars.
import { describe, expect, it } from 'vitest'
import { InMemoryAdapter } from '../memory/in-memory'
import { adapterLogStore, createChangeLog, type Subject } from './change-log'
import { createOperationBatch, applyOperations } from './operation-batch'

interface Jar { label: string; grams: number }
type Op = { type: 'add'; id: string; label: string; grams: number } | { type: 'take'; id: string; grams: number } | { type: 'throw'; id: string }

function shelf(start: Record<string, Jar> = { a: { label: 'rice', grams: 500 }, b: { label: 'oats', grams: 200 } }) {
  const jars = new Map(Object.entries(structuredClone(start)))
  const broken = new Set<string>()
  const subject: Subject<Jar> = {
    read: async (id) => structuredClone(jars.get(id) ?? null),
    write: async (changes) => changes.map(({ id, to }) => {
      if (broken.has(id)) return { id, error: 'stuck lid' }
      if (to === null) jars.delete(id)
      else jars.set(id, structuredClone(to))
      return { id }
    }),
    same: (x, y) => JSON.stringify(x) === JSON.stringify(y),
  }
  const log = createChangeLog<Jar>({ kind: 'jar', subject, store: adapterLogStore(new InMemoryAdapter(), { prefix: 'log:', retain: 1000 }) })
  const batch = createOperationBatch<Jar, Op>({
    log,
    read: async () => ({ items: [...jars].map(([id, state]) => ({ id, state: structuredClone(state) })) }),
    rules: {
      apply(draft, op) {
        const jar = draft.get(op.id)
        if (op.type === 'add') {
          if (jar) return `there is already a jar ${op.id}`
          draft.set(op.id, { label: op.label, grams: op.grams })
        } else if (!jar) return `no jar ${op.id}`
        else if (op.type === 'throw') draft.delete(op.id)
        else if (jar.grams < op.grams) return `only ${jar.grams} g in ${op.id}`
        else draft.set(op.id, { ...jar, grams: jar.grams - op.grams })
      },
      validate: (draft) => (draft.ids().length > 4 ? ['the shelf holds four jars'] : []),
    },
  })
  const contents = () => Object.fromEntries([...jars].sort(([x], [y]) => x.localeCompare(y)))
  return { jars, broken, batch, log, contents }
}

const ops: Op[] = [{ type: 'take', id: 'a', grams: 100 }, { type: 'throw', id: 'b' }, { type: 'add', id: 'c', label: 'salt', grams: 50 }]

describe('operation batch', () => {
  it('previews without writing, applies all, and undo restores exactly', async () => {
    const s = shelf()
    const before = s.contents()
    const preview = await s.batch.preview(ops)
    expect(preview.status).toBe('ready')
    expect(s.contents()).toEqual(before)
    expect(await s.batch.apply(preview, { label: 'cook' })).toEqual({ status: 'needs_confirmation' })
    expect(s.contents()).toEqual(before)
    const result = await s.batch.apply(preview, { label: 'cook', confirmed: true })
    if (result.status !== 'applied') throw new Error(result.status)
    expect(s.contents()).toEqual({ a: { label: 'rice', grams: 400 }, c: { label: 'salt', grams: 50 } })
    expect((await s.batch.undo(result.record.actionId)).conflicts).toEqual([])
    expect(s.contents()).toEqual(before)
  })

  it('rejects the whole batch for one bad operation, or a bad result', async () => {
    const s = shelf()
    const before = s.contents()
    const bad = await s.batch.preview([ops[0]!, { type: 'take', id: 'b', grams: 900 }])
    expect(bad).toMatchObject({ status: 'rejected', reasons: [{ index: 1, reason: 'only 200 g in b' }] })
    expect(await s.batch.apply(bad, { label: 'x', confirmed: true })).toEqual({ status: 'nothing' })
    const full = await s.batch.preview(['c', 'd', 'e'].map((id): Op => ({ type: 'add', id, label: id, grams: 1 })))
    expect(full).toMatchObject({ status: 'rejected', reasons: [{ reason: 'the shelf holds four jars' }] })
    expect(s.contents()).toEqual(before)
  })

  it('refuses a stale revision, at preview and at apply', async () => {
    const s = shelf()
    const base = await s.batch.revision()
    expect((await s.batch.preview(ops, { baseRevision: base })).status).toBe('ready')
    const preview = await s.batch.preview(ops)
    // An item the batch does not touch still moves the revision.
    s.jars.set('z', { label: 'tea', grams: 10 })
    expect((await s.batch.preview(ops, { baseRevision: base })).status).toBe('stale')
    const before = s.contents()
    expect(await s.batch.apply(preview, { label: 'x', confirmed: true })).toEqual({ status: 'stale' })
    expect(s.contents()).toEqual(before)
  })

  it('undoes what was written when one write fails', async () => {
    const s = shelf()
    const before = s.contents()
    s.broken.add('b')
    const result = await s.batch.apply(await s.batch.preview(ops), { label: 'x', confirmed: true })
    expect(result).toEqual({ status: 'failed', error: 'b: stuck lid' })
    expect(s.contents()).toEqual(before)
  })

  it('restores nothing when an item changed since', async () => {
    const s = shelf()
    const result = await s.batch.apply(await s.batch.preview(ops), { label: 'x', confirmed: true })
    if (result.status !== 'applied') throw new Error(result.status)
    s.jars.set('a', { label: 'rice', grams: 1 })
    const after = s.contents()
    expect(await s.batch.undo(result.record.actionId)).toEqual({ restored: [], conflicts: [{ id: 'a', reason: 'changed_since' }] })
    expect(s.contents()).toEqual(after)
  })

  it('random sequences: each batch is all or nothing, and undoing them in reverse restores the start', async () => {
    for (let seed = 1; seed <= 20; seed++) {
      let n = seed
      const random = (max: number) => (n = (n * 48271) % 2147483647) % max
      const s = shelf()
      const start = s.contents()
      const done: string[] = []
      for (let round = 0; round < 8; round++) {
        const batch = Array.from({ length: 1 + random(4) }, (): Op => {
          const id = 'abcde'[random(5)]!
          const kind = random(3)
          return kind === 0 ? { type: 'add', id, label: id, grams: random(300) } : kind === 1 ? { type: 'take', id, grams: random(300) } : { type: 'throw', id }
        })
        const before = s.contents()
        const preview = await s.batch.preview(batch)
        const result = await s.batch.apply(preview, { label: `r${round}`, confirmed: true })
        if (result.status === 'applied') done.push(result.record.actionId)
        else expect(s.contents()).toEqual(before)
        if (preview.status === 'rejected') expect(result.status).toBe('nothing')
      }
      for (const id of done.reverse()) expect((await s.batch.undo(id)).conflicts).toEqual([])
      expect(s.contents()).toEqual(start)
    }
  })
})

describe('applyOperations', () => {
  const rules = {
    apply(draft: { get(id: string): number | undefined; set(id: string, n: number): void }, op: { id: string; add: number }) {
      const next = (draft.get(op.id) ?? 0) + op.add
      if (next < 0) return `${op.id} would be negative`
      draft.set(op.id, next)
    },
  }
  const stock = [{ id: 'apples', state: 2 }]

  it('gives the new items, and says when nothing changed', () => {
    expect(applyOperations(stock, [{ id: 'apples', add: 1 }], rules)).toMatchObject({ ok: true, changed: true, items: [{ id: 'apples', state: 3 }] })
    expect(applyOperations(stock, [{ id: 'apples', add: 0 }], rules)).toMatchObject({ ok: true, changed: false })
    expect(stock[0]!.state).toBe(2)
  })

  it('gives every reason and no items when one is refused', () => {
    expect(applyOperations(stock, [{ id: 'apples', add: 1 }, { id: 'apples', add: -9 }], rules)).toEqual({ ok: false, reasons: [{ index: 1, reason: 'apples would be negative' }] })
  })
})
