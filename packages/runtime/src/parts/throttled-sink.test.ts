import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createThrottledSink } from './view-state'

describe('createThrottledSink', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('shows the newest value once per interval, not once per push', () => {
    const shown: string[] = []
    const sink = createThrottledSink<string>((v) => shown.push(v))
    sink.push('a')
    sink.push('b')
    sink.push('c')
    expect(shown).toEqual([])
    vi.advanceTimersByTime(79)
    expect(shown).toEqual([])
    vi.advanceTimersByTime(1)
    expect(shown).toEqual(['c'])
    sink.push('d')
    vi.advanceTimersByTime(80)
    expect(shown).toEqual(['c', 'd'])
  })

  it('adds pushed values to the current one with merge, and keeps the total after a show', () => {
    const shown: string[] = []
    const sink = createThrottledSink<string>((v) => shown.push(v), { start: '', merge: (a, b) => a + b })
    sink.push('Hel')
    sink.push('lo')
    vi.advanceTimersByTime(80)
    sink.push(' there')
    vi.advanceTimersByTime(80)
    expect(shown).toEqual(['Hello', 'Hello there'])
  })

  it('end drops a pending show and a later push starts a new timer', () => {
    const shown: string[] = []
    const sink = createThrottledSink<string>((v) => shown.push(v), { intervalMs: 10 })
    sink.push('x')
    sink.end()
    vi.advanceTimersByTime(50)
    expect(shown).toEqual([])
    sink.end()
    sink.push('y')
    vi.advanceTimersByTime(10)
    expect(shown).toEqual(['y'])
  })
})
