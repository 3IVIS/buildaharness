import { describe, expect, it } from 'vitest'
import { createMetrics } from './metrics'

const fakeStorage = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), all: () => [...m.values()].join('|') } }

describe('the usage counts', () => {
  it('count nothing until the person turns them on', () => {
    const s = fakeStorage()
    const m = createMetrics(s)
    m.record('run_finished', 'doc')
    expect(m.snapshot()).toEqual({})
    expect(s.all()).toBe('')
  })
  it('count by name and template once on, keep only those, and clear', () => {
    const s = fakeStorage()
    const m = createMetrics(s)
    m.setEnabled(true)
    m.record('run_finished', 'doc'); m.record('run_finished', 'doc'); m.record('cases_run', 'doc')
    expect(m.snapshot()).toEqual({ run_finished: { doc: 2 }, cases_run: { doc: 1 } })
    m.clear()
    expect(m.snapshot()).toEqual({})
    expect(m.enabled()).toBe(true)
    m.setEnabled(false)
    expect(m.enabled()).toBe(false)
  })
  it('works for the tab where storage throws', () => {
    const bad = { getItem: () => { throw new Error('blocked') }, setItem: () => { throw new Error('blocked') }, removeItem: () => { throw new Error('blocked') } }
    const m = createMetrics(bad)
    m.setEnabled(true)
    m.record('project_kept', 't')
    expect(m.snapshot()).toEqual({ project_kept: { t: 1 } })
  })
})
