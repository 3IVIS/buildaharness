import { describe, expect, it } from 'vitest'
import { createRecordOps, declaredOp, gives, saves } from './article-ops'

interface Rec { n: number; log: string[] }
const make = () => {
  const data = new Map<string, Rec>([['a', { n: 1, log: [] }]])
  const calls: string[] = []
  const port = {
    get: async (id: string) => { calls.push(`get ${id}`); const r = data.get(id); if (!r) throw new Error(`No record ${id}.`); return r },
    save: async (id: string, r: Rec) => { calls.push(`save ${id}`); data.set(id, r) },
  }
  const ops = createRecordOps<Rec, {
    add: (r: Rec, by: number) => ReturnType<typeof saves<Rec, number>>
    peek: (r: Rec) => { result: number }
    maybe: (r: Rec, ok: boolean) => Promise<{ save?: Rec; result: { ok: boolean } }>
  }>(port, {
    add: (r, by) => saves({ ...r, n: r.n + by }, r.n + by),
    peek: (r) => gives(r.n),
    maybe: async (r, ok) => (ok ? saves({ ...r, log: [...r.log, 'x'] }, { ok: true }) : gives({ ok: false })),
  })
  return { data, calls, ops }
}

describe('article_ops', () => {
  it('loads, computes, saves and gives the result', async () => {
    const { ops, data, calls } = make()
    expect(await ops.add('a', 2)).toBe(3)
    expect(data.get('a')?.n).toBe(3)
    expect(calls).toEqual(['get a', 'save a'])
  })
  it('does not save when the operation gives only a result', async () => {
    const { ops, calls } = make()
    expect(await ops.peek('a')).toBe(1)
    expect(await ops.maybe('a', false)).toEqual({ ok: false })
    expect(calls).toEqual(['get a', 'get a'])
    expect(await ops.maybe('a', true)).toEqual({ ok: true })
  })
  it('a missing record throws before the operation runs', async () => {
    const { ops } = make()
    await expect(ops.add('zz', 1)).rejects.toThrow('No record zz.')
  })
})

describe('article_ops declared operations', () => {
  interface Doc { meta: { note?: string; items: { id: string; state: string; purpose?: string }[] } }
  const doc: Doc = { meta: { items: [{ id: 'a', state: 'open' }, { id: 'b', state: 'open' }] } }
  const table = {
    setNote: declaredOp<Doc, [string]>({ kind: 'set_field', path: ['meta', 'note'], arg: 0 }),
    setState: declaredOp<Doc, [string, string]>({ kind: 'patch_item', list: ['meta', 'items'], set: { state: { arg: 1 } }, missing: 'No item {id}.' }),
    setPurpose: declaredOp<Doc, [string, string]>({ kind: 'patch_item', list: ['meta', 'items'], set: { purpose: { arg: 1, blankIsUndefined: true } }, missing: 'No item {id}.' }),
    close: declaredOp<Doc, [string]>({ kind: 'patch_item', list: ['meta', 'items'], set: { state: { value: 'closed' } }, missing: 'No item {id}.' }),
  }
  it('sets a field at a path without touching the rest', () => {
    const out = table.setNote(doc, 'hello')
    expect(out.save?.meta.note).toBe('hello')
    expect(out.save?.meta.items).toBe(doc.meta.items)
    expect(doc.meta.note).toBeUndefined()
  })
  it('patches only the item with that id and throws when there is none', () => {
    const out = table.setState(doc, 'b', 'done')
    expect(out.save?.meta.items).toEqual([{ id: 'a', state: 'open' }, { id: 'b', state: 'done' }])
    expect(out.save?.meta.items[0]).toBe(doc.meta.items[0])
    expect(() => table.setState(doc, 'zz', 'x')).toThrow('No item zz.')
  })
  it('trims text to undefined when blank, and takes fixed values', () => {
    expect(table.setPurpose(doc, 'a', '  ').save?.meta.items[0]).toEqual({ id: 'a', state: 'open', purpose: undefined })
    expect(table.setPurpose(doc, 'a', ' why ').save?.meta.items[0].purpose).toBe('why')
    expect(table.close(doc, 'a').save?.meta.items[0].state).toBe('closed')
  })
  it('removes an item and the references to it, and treats a missing list as empty', () => {
    interface D2 { items?: { id: string; refs: string[] }[] }
    const d: D2 = { items: [{ id: 'a', refs: ['b'] }, { id: 'b', refs: ['a', 'c'] }] }
    const rm = declaredOp<D2, [string]>({ kind: 'remove_item', list: ['items'], refs: 'refs' })
    expect(rm(d, 'a').save).toEqual({ items: [{ id: 'b', refs: ['c'] }] })
    expect(declaredOp<D2, [string]>({ kind: 'remove_item', list: ['items'] })({}, 'a').save).toEqual({ items: [] })
  })
  it('patches from the clock, the item and a map, and does nothing to a missing item when no missing text is declared', () => {
    interface C { claims: { id: string; quote: string; author: string; kind: string; confirmed?: boolean }[] }
    const c: C = { claims: [{ id: 'x', quote: 'q', author: 'model', kind: 'fact' }] }
    const confirm = declaredOp<C, [string, string?]>({ kind: 'patch_item', list: ['claims'], missing: 'No claim {id}.', set: { confirmed: { value: true }, kind: { arg: 1, orItem: 'kind' }, author: { mapItem: 'author', map: { model: 'mixed' } } } })
    expect(confirm(c, 'x').save?.claims[0]).toEqual({ id: 'x', quote: 'q', author: 'mixed', kind: 'fact', confirmed: true })
    expect(confirm(c, 'x', 'opinion').save?.claims[0].kind).toBe('opinion')
    expect(() => confirm(c, 'y')).toThrow('No claim y.')
    const look = declaredOp<C, [string, string]>({ kind: 'patch_item', list: ['claims'], set: { lookup: { object: { at: { now: true }, claimText: { item: 'quote' }, outcome: { arg: 1 } } } } }, { now: () => 'T' })
    expect(look(c, 'x', 'none').save?.claims[0]).toMatchObject({ lookup: { at: 'T', claimText: 'q', outcome: 'none' } })
    expect(look(c, 'zz', 'none').save?.claims).toEqual(c.claims)
  })
  it('picks the entry at an index without saving, and throws when there is none', () => {
    const pick = declaredOp<{ v: string[] }, [number], string>({ kind: 'pick_index', list: ['v'], missing: 'No version {index}.' })
    expect(pick({ v: ['a', 'b'] }, 1)).toEqual({ result: 'b' })
    expect(() => pick({ v: ['a'] }, 3)).toThrow('No version 3.')
  })
})
