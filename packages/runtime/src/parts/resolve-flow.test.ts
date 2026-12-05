import { describe, expect, it } from 'vitest'
import { acceptedReport, checkedReport, countReport, resolveAllFlow, resolveCategoryFlow, suggestionReport, type CategoryPorts, type IssueRules } from './resolve-flow'

describe('resolveAllFlow', () => {
  const order = ['a', 'b', 'c'] as const
  const one = async <C extends string>(category: C) => ({ category, done: 1, note: category as string })
  it('runs the wanted categories in order and reports progress', async () => {
    const seen: string[] = []
    const r = await resolveAllFlow(order, 'z', { categories: ['c', 'a'], onProgress: (d, t, c) => seen.push(`${d}/${t} ${c}`) }, one)
    expect(r.map((x) => x.category)).toEqual(['a', 'c'])
    expect(seen).toEqual(['0/2 a', '1/2 c'])
  })
  it('stops between categories and then does not accept', async () => {
    let n = 0
    const r = await resolveAllFlow(order, 'z', { accept: true, shouldStop: () => n++ >= 1 }, one)
    expect(r.map((x) => x.category)).toEqual(['a'])
  })
  it('accepts last when asked', async () => {
    const r = await resolveAllFlow(order, 'z', { accept: true }, one)
    expect(r.map((x) => x.category)).toEqual(['a', 'b', 'c', 'z'])
  })
})

describe('reports', () => {
  it('words each outcome', () => {
    expect(suggestionReport('x', 0, 'none')).toEqual({ category: 'x', done: 0, note: 'none' })
    expect(suggestionReport('x', 1, 'n', 'm').note).toBe('1 suggested change added (m). Accept them under Suggested changes.')
    expect(suggestionReport('x', 2, 'n').note).toBe('2 suggested changes added. Accept them under Suggested changes.')
    expect(acceptedReport('x', 2, 1).note).toBe('2 accepted, 1 no longer fit. The text as it was is saved in History.')
    expect(checkedReport('x', 1, 3, 'm').note).toBe('1 of 3 checked (m).')
    expect(countReport('x', 4, 'dismissed').note).toBe('4 dismissed.')
  })
})

describe('resolveCategoryFlow', () => {
  type M = { n: number; items: string[] }
  const rules: IssueRules<'a' | 'b' | 'c' | 'd', M, string> = {
    a: { kind: 'accept_all' },
    b: { kind: 'update', count: (m) => m.items.length, apply: (m) => ({ ...m, items: [] }), verb: 'cleared' },
    c: { kind: 'check', pick: (m) => m.items.map((id) => ({ id })), limit: 2 },
    d: { kind: 'suggest', pick: (m) => m.items, empty: 'Nothing.', line: (i) => `- ${i}`, instruction: 'Fix:\n{lines}', refs: (items) => ({ ids: items }), none: 'No safe way.' },
  }
  const mk = (category: 'a' | 'b' | 'c' | 'd', over: Partial<CategoryPorts<{ meta: M }, M, 'a' | 'b' | 'c' | 'd'>> = {}) => {
    const saved: M[] = []
    const asked: string[] = []
    const ports: CategoryPorts<{ meta: M }, M, 'a' | 'b' | 'c' | 'd'> = {
      metaOf: (b) => b.meta, markdownOf: () => 'md', save: async (_b, m) => void saved.push(m),
      suggest: async (i) => { asked.push(i); return { status: 'suggested', added: [1, 2] } },
      acceptAll: async () => ({ accepted: 2, skipped: 1 }),
      checkClaim: async (m) => ({ ...m, n: m.n + 1 }), checkModel: (m) => m ?? 'chk', failed: 'failed', category, ...over,
    }
    return { ports, saved, asked }
  }
  const bundle = { meta: { n: 0, items: ['x', 'y', 'z'] } }
  it('accepts, updates, checks (capped) and asks for suggestions by rule', async () => {
    expect((await resolveCategoryFlow(rules, mk('a').ports, bundle, undefined)).done).toBe(2)
    const b = mk('b')
    expect(await resolveCategoryFlow(rules, b.ports, bundle, undefined)).toEqual({ category: 'b', done: 3, note: '3 cleared.' })
    expect(b.saved[0]?.items).toEqual([])
    const c = mk('c')
    expect((await resolveCategoryFlow(rules, c.ports, bundle, undefined)).note).toBe('2 of 2 checked (chk).')
    expect(c.saved[0]?.n).toBe(2)
    const d = mk('d')
    expect((await resolveCategoryFlow(rules, d.ports, bundle, 'm')).done).toBe(2)
    expect(d.asked).toEqual(['Fix:\n- x\n- y\n- z'])
  })
  it('says so when there is nothing, and when the suggestions failed', async () => {
    expect((await resolveCategoryFlow(rules, mk('d').ports, { meta: { n: 0, items: [] } }, undefined)).note).toBe('Nothing.')
    expect((await resolveCategoryFlow(rules, mk('d', { suggest: async () => ({ status: 'failed', added: [] }) }).ports, bundle, undefined)).note).toBe('failed')
  })
})
