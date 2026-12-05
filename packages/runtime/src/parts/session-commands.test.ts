import { describe, expect, it } from 'vitest'
import { acceptMemoryProposal, asCategory, confirmPendingFact, dismissMemoryProposal, forgetArchivedFact, forgetListedFact, parseListIndex, readPlanGraph, rejectPendingFact, restoreArchivedMemory, sketchWithSpend, undoMemoryChange, type MemoryChangePorts, type PendingFactPorts } from './session-commands'

const pending = (over: Partial<PendingFactPorts<string, 'health' | 'other'>> = {}): PendingFactPorts<string, 'health' | 'other'> => ({
  categories: ['health', 'other'],
  confirmCategory: async () => [{ fact: 'a', conflictNotice: 'c' }, { fact: 'b' }],
  confirmIndex: async (i) => (i === 0 ? { fact: 'x', conflictNotice: 'n' } : undefined),
  rejectCategory: async () => ['r'],
  rejectIndex: async (i) => (i === 0 ? 'r0' : undefined),
  forget: async (i, _s, erase) => (i === 0 ? `f${erase}` : undefined),
  forgetArchived: async (i) => (i === 0 ? 'z' : undefined),
  ...over,
})

describe('selectors', () => {
  it('a list index is 1-based and positive; a category matches case-insensitively', () => {
    expect(parseListIndex(' 3 ')).toBe(2)
    expect(parseListIndex('0')).toBeUndefined()
    expect(parseListIndex('abc')).toBeUndefined()
    expect(asCategory(' Health ', ['health'] as const)).toBe('health')
    expect(asCategory('3', ['health'] as const)).toBeUndefined()
  })
})

describe('pending facts', () => {
  it('confirm by category keeps only the real conflict notices; by index reports the one fact', async () => {
    expect(await confirmPendingFact(pending(), 'health')).toEqual({ ok: true, facts: ['a', 'b'], conflictNotices: ['c'] })
    expect(await confirmPendingFact(pending(), '1')).toEqual({ ok: true, facts: ['x'], conflictNotices: ['n'] })
    expect(await confirmPendingFact(pending(), '2')).toEqual({ ok: false, error: 'No pending fact #2.' })
    expect(await confirmPendingFact(pending({ confirmCategory: async () => [] }), 'other')).toEqual({ ok: false, error: 'No pending facts in category "other".' })
    expect(await confirmPendingFact(pending(), 'zzz')).toEqual({ ok: false, error: 'Usage: /memory confirm <n> or /memory confirm <category>' })
  })
  it('reject, forget and archive forget have their own sentences', async () => {
    expect(await rejectPendingFact(pending(), 'health')).toEqual({ ok: true, facts: ['r'], conflictNotices: [] })
    expect(await rejectPendingFact(pending(), '5')).toEqual({ ok: false, error: 'No pending fact #5.' })
    expect(await rejectPendingFact(pending(), 'x')).toEqual({ ok: false, error: 'Usage: /memory reject <n> or /memory reject <category>' })
    expect(await forgetListedFact(pending(), '1', 's', true)).toEqual({ ok: true, facts: ['ftrue'], conflictNotices: [] })
    expect(await forgetListedFact(pending(), '2', 's', false)).toEqual({ ok: false, error: 'No fact #2.' })
    expect(await forgetListedFact(pending(), 'health', 's', false)).toEqual({ ok: false, error: 'Usage: /memory forget <n>' })
    expect(await forgetArchivedFact(pending(), '1')).toMatchObject({ ok: true, facts: ['z'] })
    expect(await forgetArchivedFact(pending(), '4')).toEqual({ ok: false, error: 'No archived fact #4.' })
  })
})

describe('memory changes', () => {
  const ports: MemoryChangePorts = { acceptProposal: async (n) => ({ ok: true, message: `accepted ${n}` }), dismissProposal: async (n) => (n === 0 ? {} : undefined), restoreArchived: async (n) => (n === 0 ? { text: 'T' } : undefined), undoAudit: async (seq) => ({ ok: true, message: `undone ${seq}` }) }
  it('each reads its selector and words its outcome', async () => {
    expect(await acceptMemoryProposal(ports, '2', 's')).toEqual({ ok: true, message: 'accepted 1' })
    expect(await acceptMemoryProposal(ports, 'x', 's')).toEqual({ ok: false, message: 'Usage: /memory consolidate accept <n>' })
    expect(await dismissMemoryProposal(ports, '1')).toEqual({ ok: true, message: 'Dismissed proposal #1; it will not be raised again.' })
    expect(await dismissMemoryProposal(ports, '3')).toEqual({ ok: false, message: 'No proposal #3.' })
    expect(await restoreArchivedMemory(ports, '1', 's')).toEqual({ ok: true, message: 'Restored: T' })
    expect(await restoreArchivedMemory(ports, '2', 's')).toEqual({ ok: false, message: 'No archived fact #2.' })
    expect(await undoMemoryChange(ports, '4', 's')).toEqual({ ok: true, message: 'undone 4' })
    expect(await undoMemoryChange(ports, '0', 's')).toEqual({ ok: false, message: 'Usage: /memory undo <seq>' })
  })
})

describe('plan sketch and graph', () => {
  it('a refused spend check makes no call; an allowed one records the usage and stamps the result', async () => {
    const log: string[] = []
    type R = { reply: string; usage?: { inputTokens: number; outputTokens: number }; kind?: string }
    const make = (allowed: boolean) => ({
      checkSpend: async () => ({ allowed, reason: 'cap' }),
      sketch: async (_r: string, onUsage: (u: { inputTokens: number; outputTokens: number }) => void): Promise<R> => { log.push('sketch'); onUsage({ inputTokens: 1, outputTokens: 2 }); return { reply: 'x' } },
      refused: (reason: string): R => ({ reply: reason }),
      recordSpend: async (_s: string, u: unknown) => { log.push(`spend ${JSON.stringify(u)}`) },
      stamp: (r: R) => { r.kind = 'posthoc' },
    })
    expect(await sketchWithSpend(make(false), 's', 'q')).toEqual({ reply: 'cap' })
    expect(log).toEqual([])
    expect(await sketchWithSpend(make(true), 's', 'q')).toEqual({ reply: 'x', usage: { inputTokens: 1, outputTokens: 2 }, kind: 'posthoc' })
    expect(log).toEqual(['sketch', 'spend {"inputTokens":1,"outputTokens":2}'])
  })
  it('the plan graph is the goal graph when it has threads, else the plan, and null on any failure', async () => {
    expect(await readPlanGraph({ loadGoalGraph: async () => ({ threads: [1] }), loadPlan: async () => 'plan' }, 's')).toEqual({ threads: [1] })
    expect(await readPlanGraph({ loadGoalGraph: async () => ({ threads: [] }), loadPlan: async () => 'plan' }, 's')).toBe('plan')
    expect(await readPlanGraph({ loadGoalGraph: async () => { throw new Error('x') }, loadPlan: async () => 'plan' }, 's')).toBeNull()
  })
})
