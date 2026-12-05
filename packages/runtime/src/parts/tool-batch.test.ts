import { describe, expect, it } from 'vitest'
import {
  trimmedAverage, nextItemBudget, batchProbeCount, projectBatch, deadEndStopRule, resolutionFromSubLoop,
  resolveRemainingBatchItems, runInvestigation, type BatchItemResolution,
} from './tool-batch'

const res = (item: string, callsUsed: number): BatchItemResolution<string> => ({ item, content: item, callsUsed, exhausted: false, status: 'found', sources: [] })

describe('tool_batch', () => {
  it('trims one min and one max from three samples', () => {
    expect(trimmedAverage([1, 2])).toBe(1.5)
    expect(trimmedAverage([1, 5, 100])).toBe(5)
    expect(nextItemBudget({ callsPerItemHistory: [1], perItemFloor: 2, slackFactor: 1.4, absoluteTurnCeiling: 40 })).toBe(3)
  })
  it('probes one of three items, two otherwise, and asks for confirmation on a large projection', () => {
    expect(batchProbeCount(3)).toBe(1)
    expect(batchProbeCount(8)).toBe(2)
    expect(projectBatch([res('a', 10), res('b', 10)], 10).needsConfirmation).toBe(true)
    expect(projectBatch([res('a', 1)], 2).needsConfirmation).toBe(false)
  })
  it('stops an item after three dead ends in a row', () => {
    const stop = deadEndStopRule((t) => t === 'web_search', (_t, text) => text === 'dead')
    expect([stop('web_search', 'dead'), stop('read_file', 'x'), stop('web_search', 'dead'), stop('web_search', 'dead')]).toEqual(['continue', 'continue', 'continue', 'stop'])
  })
  it('maps sub-loop results to statuses', () => {
    expect(resolutionFromSubLoop('a', { result: { kind: 'final', content: 'x', sources: ['s'] }, iterationsUsed: 2 }).status).toBe('found')
    expect(resolutionFromSubLoop('a', { result: { kind: 'escalated', reason: 'r' }, iterationsUsed: 2 }).status).toBe('truncated_while_productive')
    expect(resolutionFromSubLoop('a', { result: { kind: 'needs_approval', reason: 'r' }, iterationsUsed: 2 }).status).toBe('not_found')
    expect(resolutionFromSubLoop('a', { result: { kind: 'final', content: 'x', sources: [] }, iterationsUsed: 3, deadEndStopped: true }).status).toBe('not_found')
  })
  it('stops at the turn ceiling and reports the items never attempted', async () => {
    const out = await resolveRemainingBatchItems([res('p', 20)], ['a', 'b', 'c'], async (item, budget) => res(item, budget + 100))
    expect(out.resolutions.map((r) => r.item)).toEqual(['p', 'a'])
    expect(out.notAttempted).toEqual(['b', 'c'])
  })
  it('walks the workspace within its budget and skips what the gate refuses', async () => {
    const files: Record<string, string> = { '.': 'a.txt\nsub', 'a.txt': 'hello', sub: '', 'sub/x': '' }
    const calls: string[] = []
    const found = await runInvestigation(
      { question: 'q', suggested_tools: ['read_file', 'list_directory'], budget: 10 } as never,
      { call: async (tool, input) => { calls.push(`${tool}:${String(input.path)}`); return files[String(input.path)] ?? '' }, has: () => true, allowed: () => true },
    )
    expect(found.map((f) => f.content)).toEqual(['a.txt:\nhello'])
    const none = await runInvestigation({ question: 'q', suggested_tools: ['read_file', 'list_directory'], budget: 10 } as never, { call: async () => 'x', has: () => true, allowed: () => false })
    expect(none).toEqual([])
  })
})
