import { describe, expect, it } from 'vitest'
import { resolveBatchItemLoop, runBatchLoop, type BatchItemResolution } from './tool-batch'

const res = (item: string, callsUsed: number): BatchItemResolution<string> => ({ item, content: item, callsUsed, exhausted: false, status: 'found', sources: [`src-${item}`] })

describe('tool_batch wrappers', () => {
  it('resolves one item through the sub-loop with the item prompt and a fresh stop rule', async () => {
    const seen: string[] = []
    const out = await resolveBatchItemLoop<string>({
      item: 'x', budget: 4, allItems: ['x', 'y'], systemPrompt: 'sys',
      deadEnd: { isTracked: () => true, isDeadEnd: () => true },
      run: async (messages, budget, prompt, stop) => {
        seen.push(messages[0].content, String(budget), prompt.includes('"x"') ? 'prompt' : 'no', stop('t', 'r'), stop('t', 'r'), stop('t', 'r'))
        return { result: { kind: 'final', content: 'c', sources: [] }, iterationsUsed: 3, deadEndStopped: true }
      },
    })
    expect(seen).toEqual(['sys', '4', 'prompt', 'continue', 'continue', 'stop'])
    expect(out.status).toBe('not_found')
  })
  it('resolves, synthesizes and measures a small batch', async () => {
    const out = await runBatchLoop<string, BatchItemResolution<string>>({
      items: ['a', 'b', 'c', 'd'],
      resolveItem: async (item) => res(item, 1),
      resolveRemaining: async (probed, remaining) => ({ resolutions: [...probed, ...remaining.map((i) => res(i, 1))], notAttempted: [] }),
      synthesize: async (r) => `n=${r.length}`,
      storeConfirmation: async () => { throw new Error('not needed') },
    })
    expect(out.kind).toBe('final')
    if (out.kind === 'final') {
      expect(out.content).toBe('n=4')
      expect(out.sources).toEqual(['src-a', 'src-b', 'src-c', 'src-d'])
      expect(out.batchBudget.itemCount).toBe(4)
    }
  })
  it('pauses with the stored confirmation on a large projection', async () => {
    let stored: unknown
    const out = await runBatchLoop<string, BatchItemResolution<string>>({
      items: Array.from({ length: 10 }, (_, i) => `i${i}`),
      resolveItem: async (item) => res(item, 10),
      resolveRemaining: async () => { throw new Error('must not resolve') },
      synthesize: async () => { throw new Error('must not synthesize') },
      storeConfirmation: async (s) => { stored = s; return 'pid' },
    })
    expect(out).toMatchObject({ kind: 'needs_approval', pendingActionId: 'pid', pendingActionKind: 'batch' })
    expect(stored).toMatchObject({ remainingItems: expect.any(Array), projectedTotal: expect.any(Number) })
  })
})
