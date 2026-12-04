import { describe, expect, it } from 'vitest'
import { FactMemoryFacade, type FactMemoryFacadeParts } from './fact-memory-facade'

class Probe extends FactMemoryFacade<any, any, any, any, any, any, any> {
  bind(parts: FactMemoryFacadeParts<any, any, any, any, any, any, any>) { this.bindFactMemory(parts) }
}

function parts(lists: Record<string, unknown[]>) {
  const calls: unknown[][] = []
  const core: any = {
    lastDroppedCount: 3, writeCount: 1, lastInjectedBlock: 'block', lastInjection: { facts: [], notShown: 0 },
    knownKeys: (durable: unknown[], limit: number) => { calls.push(['knownKeys', durable, limit]); return [] },
    forgetFact: async (...a: unknown[]) => { calls.push(['forgetFact', ...a]); return undefined },
    rejectPendingFact: async () => ({ text: 'p' }),
    status: async (s: string) => ({ s }),
  }
  const digests: any = { forget: async (id?: string) => (id ? 1 : 5), store: { name: 'store' }, usage: { inputTokens: 1, outputTokens: 2, costUsd: 0 } }
  const wiring: any = { getEvents: async (limit: number) => [{ limit }], getAuditLog: async (limit: number) => [{ limit }], addEventSink: () => {} }
  const repo: any = { list: async (key: string) => lists[key] ?? [] }
  return { calls, p: { core, wiring, digests, repo, keys: { durable: 'd', proposals: 'p', archive: 'a' }, migrate: (f: any) => ({ ...f, migrated: true }) } as FactMemoryFacadeParts<any, any, any, any, any, any, any> }
}

describe('FactMemoryFacade', () => {
  it('refuses to be used before it is bound', async () => {
    await expect(new Probe().getDurableFacts()).rejects.toThrow('fact memory is not bound')
  })

  it('delegates to the bound parts and migrates stored facts on read', async () => {
    const { p, calls } = parts({ d: [{ text: 'a' }], p: [{ id: 1 }], a: [{ text: 'x' }] })
    const f = new Probe()
    f.bind(p)
    expect(f.lastDroppedCount).toBe(3)
    f.writeCount = 7
    expect((p.core as any).writeCount).toBe(7)
    expect(f.getInjectedBlock()).toBe('block')
    expect(await f.getDurableFacts()).toEqual([{ text: 'a', migrated: true }])
    await f.getKnownFactKeys(5)
    expect(calls[0]).toEqual(['knownKeys', [{ text: 'a', migrated: true }], 5])
    expect(await f.getConsolidationProposals()).toEqual([{ id: 1 }])
    expect(await f.getArchivedFacts()).toEqual([{ text: 'x' }])
    await f.forgetFact(2, 's', true)
    expect(calls[1]).toEqual(['forgetFact', 2, 's', true])
    expect(await f.getEvents(4)).toEqual([{ limit: 4 }])
    expect(await f.getAuditLog()).toEqual([{ limit: 20 }])
    expect(await f.forgetDigests()).toBe(5)
    expect(f.digests).toEqual({ name: 'store' })
    expect(await f.rejectPendingFact(0)).toEqual({ text: 'p' })
    expect(await f.getMemoryStatus('s1')).toEqual({ s: 's1' })
  })
})
