import { describe, expect, it } from 'vitest'
import { runVerification, verifyClaimOnWeb, type VerifyFlowEntry, type VerifyOnePorts } from './claim-verify-flow'

const entry = (claimId: string, outcome: string): VerifyFlowEntry => ({ claimId, quote: claimId, outcome, found: [] })

describe('runVerification', () => {
  it('verifies claim by claim and honours a stop between claims', async () => {
    const done: string[] = []
    let stop = false
    const r = await runVerification<VerifyFlowEntry>(['a', 'b', 'c'], 2, { shouldStop: () => stop, onEntry: (e) => done.push(e.claimId) }, {
      hasRepos: () => false, searchRepos: async () => [], canSearchWeb: () => true,
      verifyOne: async (id) => { if (id === 'a') stop = true; return entry(id, 'supported') },
    })
    expect(done).toEqual(['a'])
    expect(r).toEqual({ entries: [entry('a', 'supported')], leftOver: 4, stopped: true })
  })

  it('passes the repoOnly flag to the single-claim step', async () => {
    const seen: boolean[] = []
    await runVerification<VerifyFlowEntry>(['a'], 0, { repoOnly: true }, { hasRepos: () => false, searchRepos: async () => [], canSearchWeb: () => true, verifyOne: async (id, r) => { seen.push(r); return entry(id, 'x') } })
    expect(seen).toEqual([true])
  })

  it('sends a claim the repository does not settle on to the web', async () => {
    const web: string[] = []
    const r = await runVerification<VerifyFlowEntry>(['a', 'b'], 0, {}, {
      hasRepos: () => true, canSearchWeb: () => true,
      searchRepos: async () => [entry('a', 'no_source_found'), entry('b', 'supported')],
      verifyOne: async (id, repoOnly) => { web.push(`${id}:${repoOnly}`); return entry(id, 'supported') },
    })
    expect(web).toEqual(['a:false'])
    expect(r.entries.map((e) => e.outcome)).toEqual(['supported', 'supported'])
  })

  it('keeps the repository result when repoOnly or no web, and reports a stop', async () => {
    const mk = (canWeb: boolean, repoOnly: boolean) => runVerification(['a'], 1, { repoOnly, shouldStop: () => true }, { hasRepos: () => true, canSearchWeb: () => canWeb, searchRepos: async () => [entry('a', 'no_source_found')], verifyOne: async () => entry('a', 'web') })
    expect((await mk(true, true)).entries[0].outcome).toBe('no_source_found')
    expect((await mk(false, false)).entries[0].outcome).toBe('no_source_found')
    expect(await mk(true, false)).toMatchObject({ stopped: true, leftOver: 1 })
  })
})

describe('verifyClaimOnWeb', () => {
  const messages = { noClaim: (c: string) => `No claim ${c}.`, noRepository: 'no repo' }
  const base = (log: string[], over: Partial<VerifyOnePorts> = {}): VerifyOnePorts => ({
    quoteOf: async () => 'the quote', hasPassage: async () => false, canSearch: () => true,
    setLookup: async (_c, o, t) => { log.push(`lookup:${o}:${t.join(',')}`) },
    findCandidates: async () => ({ status: 'found', results: [{ url: 'u1', title: 't1' }, { url: 'u2', title: 't2' }] }),
    addWebSource: async (u) => `src-${u}`, readSource: async () => 'read',
    attachProposed: async (_c, s) => { log.push(`attach:${s}`) }, dropFound: async (_c, s) => { log.push(`drop:${s.join(',')}`) },
    check: async () => ({ checked: true, verdict: 'supported', reason: 'ok' }), ...over,
  })

  it('reports a missing claim', async () => {
    expect(await verifyClaimOnWeb('k', 3, false, base([], { quoteOf: async () => undefined }), messages)).toMatchObject({ outcome: 'could_not_check', reason: 'No claim k.' })
  })

  it('searches, keeps the pages read and returns the verdict', async () => {
    const log: string[] = []
    const r = await verifyClaimOnWeb('k', 1, false, base(log), messages)
    expect(r).toEqual({ claimId: 'k', quote: 'the quote', outcome: 'supported', found: ['u1'], reason: 'ok' })
    expect(log).toEqual(['attach:src-u1'])
  })

  it('drops pages that did not read, and records no results when none did', async () => {
    const log: string[] = []
    const r = await verifyClaimOnWeb('k', 3, false, base(log, { readSource: async () => 'unreachable' }), messages)
    expect(r.outcome).toBe('no_source_found')
    expect(log).toEqual(['drop:src-u1', 'drop:src-u2', 'lookup:no_results:'])
  })

  it('drops the pages and records the lookup when none backs the claim', async () => {
    const log: string[] = []
    const r = await verifyClaimOnWeb('k', 2, false, base(log, { check: async () => ({ checked: true, verdict: 'not_supported', reason: 'nope' }) }), messages)
    expect(r).toMatchObject({ outcome: 'no_source_found', reason: 'nope', found: [] })
    expect(log.slice(-2)).toEqual(['drop:src-u1,src-u2', 'lookup:none_supported:u1,u2'])
  })

  it('handles no repository, no search, a failed search and no results', async () => {
    expect(await verifyClaimOnWeb('k', 1, true, base([]), messages)).toMatchObject({ outcome: 'cannot_search', reason: 'no repo' })
    const log: string[] = []
    expect((await verifyClaimOnWeb('k', 1, false, base(log, { canSearch: () => false }), messages)).outcome).toBe('cannot_search')
    expect(log).toEqual(['lookup:unavailable:'])
    expect(await verifyClaimOnWeb('k', 1, false, base([], { findCandidates: async () => ({ status: 'failed', results: [], reason: 'down' }) }), messages)).toMatchObject({ outcome: 'search_failed', reason: 'down' })
    const l2: string[] = []
    expect((await verifyClaimOnWeb('k', 1, false, base(l2, { findCandidates: async () => ({ status: 'found', results: [] }) }), messages)).outcome).toBe('no_source_found')
  })

  it('checks a claim that already has a passage without searching', async () => {
    const log: string[] = []
    const r = await verifyClaimOnWeb('k', 1, true, base(log, { hasPassage: async () => true, check: async () => ({ checked: false, reason: 'why' }) }), messages)
    expect(r).toMatchObject({ outcome: 'could_not_check', reason: 'why', found: [] })
    expect(log).toEqual([])
  })
})
