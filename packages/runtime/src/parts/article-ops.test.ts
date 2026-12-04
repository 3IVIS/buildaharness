import { describe, expect, it } from 'vitest'
import { createRecordOps, gives, saves } from './article-ops'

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
