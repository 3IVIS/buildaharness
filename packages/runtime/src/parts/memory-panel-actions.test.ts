import { describe, it, expect, vi } from 'vitest'
import { factOutcomeMessage, loadMemoryPanelData, memoryPanelActions, loadDiagnosticsData, forgotDigestsMessage, memoryEnabledMessage, type MemoryActionPort } from './memory-panel-actions'

const ok = { ok: true as const, facts: [{ text: 'likes tea' }], conflictNotices: ['conflicts with coffee'] }

function port(over: Partial<MemoryActionPort<string, 'auto' | 'staged'>> = {}): MemoryActionPort<string, 'auto' | 'staged'> {
  return {
    confirmPendingFact: async () => ok, rejectPendingFact: async () => ok, forgetFact: vi.fn(async () => ok), undoMemoryChange: vi.fn(async () => ({ message: 'undone' })),
    forgetArchivedFact: async () => ok, acceptMemoryProposal: async () => ({ message: 'accepted' }), dismissMemoryProposal: async () => ({ message: 'dismissed' }),
    restoreArchivedMemory: async () => ({ message: 'restored' }), forgetDigests: async () => 2, exportMemory: async () => 'DATA', consolidateMemory: async () => ({ message: 'merged' }),
    setMemoryEnabled: vi.fn(async () => undefined), setMemoryWriteMode: vi.fn(), ...over,
  }
}

describe('memory panel actions', () => {
  it('words a fact outcome', () => {
    expect(factOutcomeMessage('confirmed', ok)).toBe('✓ confirmed: likes tea\n⚠ conflicts with coffee')
    expect(factOutcomeMessage('confirmed', { ok: false, error: 'no such fact' })).toBe('✗ no such fact')
    expect(forgotDigestsMessage(1)).toBe('Forgot 1 session digest.')
    expect(forgotDigestsMessage(2)).toBe('Forgot 2 session digests.')
    expect(memoryEnabledMessage(true)).toBe('Memory writes are on.')
  })
  it('loads the panel reads together', async () => {
    const data = await loadMemoryPanelData({
      getMemoryStatus: async (id) => `status:${id}`, getMemorySummary: async () => 'sum', memoryHistory: async (n) => `hist:${n}`, listArchivedFacts: async () => ['a'],
      restorableArchiveCount: async () => 3, memoryProposals: async () => ['p'], listSessionDigests: async () => ['d'], memoryWriterFlags: () => ({ w: true }),
    }, 's1')
    expect(data).toEqual({ status: 'status:s1', summary: 'sum', history: 'hist:50', archive: ['a'], restorableCount: 3, proposals: ['p'], digests: ['d'], writers: { w: true } })
  })
  it('runs each action with the session id and says its result', async () => {
    const p = port()
    const a = memoryPanelActions(p, () => 's1')
    expect(await a.forget('2', true)).toContain('forgotten: likes tea')
    expect(p.forgetFact).toHaveBeenCalledWith('2', 's1', true)
    await a.forget('2')
    expect(p.forgetFact).toHaveBeenLastCalledWith('2', 's1', false)
    expect(await a.undo(4)).toBe('undone')
    expect(p.undoMemoryChange).toHaveBeenCalledWith('4', 's1')
    expect(await a.forgetDigests()).toBe('Forgot 2 session digests.')
    expect(await a.consolidate()).toBe('merged')
  })
  it('exports through the surface and switches the mode live and kept', async () => {
    const p = port()
    const a = memoryPanelActions(p, () => 's')
    const saved: string[] = []
    expect(await a.exportMemory((d) => saved.push(d))).toBe('Exported learned memory.')
    expect(saved).toEqual(['DATA'])
    const kept: string[] = []
    expect(await a.setMode('staged', async (m) => { kept.push(m) })).toBe('Memory write mode: staged.')
    expect(p.setMemoryWriteMode).toHaveBeenCalledWith('staged')
    expect(kept).toEqual(['staged'])
    await a.setEnabled(false)
    expect(p.setMemoryEnabled).toHaveBeenCalledWith(false)
  })
  it('loads diagnostics together', async () => {
    const d = await loadDiagnosticsData({ getMemorySummary: async () => 'm', getTranscript: async () => [1, 2], getSpendState: async () => 7 }, 's', async () => ['ok'], (n) => `spent ${n}`)
    expect(d).toEqual({ summary: 'm', transcriptLength: 2, healthChecks: ['ok'], spendCapLine: 'spent 7' })
  })
})
