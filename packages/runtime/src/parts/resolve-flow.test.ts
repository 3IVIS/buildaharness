import { describe, expect, it } from 'vitest'
import { acceptedReport, checkedReport, countReport, resolveAllFlow, suggestionReport } from './resolve-flow'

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
