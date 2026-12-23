import { describe, expect, it } from 'vitest'
import { checkCurrency, checkSupport, claimCheckInput } from './claim-check'

const web = { id: 's1', kind: 'web', passage: 'p99 18 ms', fingerprint: 'f1' }
const say = { id: 's2', kind: 'say_so', passage: 'trust me', fingerprint: 'f2' }

describe('claim check', () => {
  it('shows the model wrapped passages and records the fingerprints it ran on', async () => {
    let seen: { sources: { passage: string }[] } | undefined
    const r = await checkSupport({ claim: 'c', context: 'ctx', sources: [web, { id: 's3', kind: 'web', passage: '  ' }] }, async (q) => { seen = q as never; return { verdict: 'supported', reason: ' ok ' } })
    expect(r).toEqual({ status: 'checked', verdict: 'supported', reason: 'ok', fingerprints: { s1: 'f1' } })
    expect(seen?.sources).toHaveLength(1)
    expect(seen?.sources[0].passage).toContain('untrusted_external_content')
    expect(Object.keys(claimCheckInput('c', 'x', [web]))).toEqual(['claim', 'context', 'sources'])
  })
  it('no text is no_sources and asks nothing', async () => {
    let asked = false
    expect(await checkSupport({ claim: 'c', context: '', sources: [{ id: 'x', kind: 'web' }] }, async () => { asked = true; return {} })).toEqual({ status: 'no_sources' })
    expect(asked).toBe(false)
  })
  it('a failing model or an unusable verdict is never a pass', async () => {
    expect(await checkSupport({ claim: 'c', context: '', sources: [web] }, async () => { throw new Error('x') })).toEqual({ status: 'not_checked', reason: 'The check could not run.' })
    expect(await checkSupport({ claim: 'c', context: '', sources: [web] }, async () => ({ verdict: 'great' }))).toEqual({ status: 'not_checked', reason: 'The check returned no usable verdict.' })
    expect(await checkSupport({ claim: 'c', context: '', sources: [web] }, async () => null)).toMatchObject({ status: 'not_checked' })
  })
  it('only say-so never reads supported', async () => {
    const r = await checkSupport({ claim: 'c', context: '', sources: [say] }, async () => ({ verdict: 'supported', reason: 'fine' }))
    expect(r).toMatchObject({ status: 'checked', verdict: 'partly_supported', reason: "Only the writer's say-so backs this. fine" })
    const mixed = await checkSupport({ claim: 'c', context: '', sources: [say, web] }, async () => ({ verdict: 'supported' }))
    expect(mixed).toMatchObject({ verdict: 'supported', reason: 'No reason given.' })
  })
  it('currency: no record or changed claim text, a changed or missing source, otherwise current', () => {
    const check = { claimText: 'c', sourceFingerprints: { s1: 'f1' } }
    expect(checkCurrency({ quote: 'c' }, undefined, [])).toBe('not_checked')
    expect(checkCurrency({ quote: 'd' }, check, [web])).toBe('not_checked')
    expect(checkCurrency({ quote: 'c' }, check, [web])).toBe('current')
    expect(checkCurrency({ quote: 'c' }, check, [])).toBe('stale')
    expect(checkCurrency({ quote: 'c' }, check, [{ ...web, fingerprint: 'zz' }])).toBe('stale')
    expect(checkCurrency({ quote: 'c' }, check, [{ ...web, freshness: 'changed' }])).toBe('stale')
  })
})

describe('checkSupport quote', () => {
  const input = { claim: 'c', context: 'c', sources: [{ id: 's', kind: 'web', passage: 'The limit is  40 items.' }] }
  const run = (quote: string) => checkSupport(input, async () => ({ verdict: 'supported', reason: 'r', quote }))
  it('keeps a quote that is in a passage word for word and drops any other', async () => {
    expect(await run('The limit is 40 items.')).toMatchObject({ quote: 'The limit is 40 items.' })
    expect(await run('The limit is 41 items.')).not.toHaveProperty('quote')
  })
})
