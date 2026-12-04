import { describe, expect, it } from 'vitest'
import { runRepoSearch, type RepoSearchPorts } from './repo-search-verify'

type Idx = { unreadable: number; listed: number }
type E = { claimId: string; quote: string; outcome: string; found: string[]; reason?: string }

function make(over: Partial<RepoSearchPorts<string, Idx, { id: string }, E>> = {}, state = { built: 0, dropped: 0 }) {
  let cached: Promise<Idx> | undefined
  const ports: RepoSearchPorts<string, Idx, { id: string }, E> = {
    reader: () => 'r',
    cachedIndex: () => cached,
    startIndex: () => { state.built++; return (cached = Promise.resolve({ unreadable: 0, listed: 10 })) },
    dropIndex: () => { state.dropped++; cached = undefined },
    claimsOf: async (ids) => ids.map((id) => ({ id, quote: `q${id}` })),
    search: async (_i, claims) => claims.map((c) => ({ id: c.id })),
    record: async (_r, _i, r, quote) => ({ claimId: r.id, quote, outcome: 'supported', found: [] }),
    ...over,
  }
  return { ports, state }
}

describe('repo search verify', () => {
  it('goes in batches, reports progress before each and records every result', async () => {
    const { ports } = make()
    const progress: string[] = []
    const entries = await runRepoSearch(['1', '2', '3'], { batchSize: 2, onProgress: (d, t) => progress.push(`${d}/${t}`) }, ports)
    expect(entries.map((e) => `${e.claimId}:${e.quote}`)).toEqual(['1:q1', '2:q2', '3:q3'])
    expect(progress).toEqual(['0/3', '2/3'])
  })

  it('stops between batches', async () => {
    const { ports } = make()
    let n = 0
    const entries = await runRepoSearch(['1', '2', '3'], { batchSize: 1, shouldStop: () => n++ >= 1 }, ports)
    expect(entries).toHaveLength(1)
  })

  it('marks a batch whose search throws as could not check', async () => {
    const { ports } = make({ search: async () => { throw new Error('boom') } })
    const entries = await runRepoSearch(['1'], {}, ports)
    expect(entries[0]).toMatchObject({ outcome: 'could_not_check', reason: 'The repository search could not run: boom' })
  })

  it('refuses a repository that was only partly readable and drops its index', async () => {
    const { ports, state } = make({ startIndex: () => Promise.resolve({ unreadable: 6, listed: 10 }) })
    await expect(runRepoSearch(['1'], {}, ports)).rejects.toThrow('6 of the repository\'s 10 files could not be read')
    expect(state.dropped).toBe(1)
  })

  it('reuses the index for the same reader and drops it when indexing failed', async () => {
    const { ports, state } = make()
    await runRepoSearch(['1'], {}, ports)
    await runRepoSearch(['1'], {}, ports)
    expect(state.built).toBe(1)
    const failing = make({ startIndex: () => Promise.reject(new Error('x')) })
    await expect(runRepoSearch(['1'], {}, failing.ports)).rejects.toThrow('x')
    expect(failing.state.dropped).toBe(1)
  })
})
