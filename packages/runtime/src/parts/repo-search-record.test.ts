import { describe, expect, it } from 'vitest'
import { evidencePassage, recordSearchResult, type RecordSearchPorts } from './repo-search-record'

function ports(log: string[]): RecordSearchPorts {
  return {
    fileText: (f) => (f === 'a.ts' ? 'l1\nl2\nl3\nl4\nl5\nl6\nl7' : undefined),
    addressOf: (f) => `repo/${f}`,
    repoName: 'repo',
    maxPassageChars: 100,
    setLookup: async (id, o, t) => { log.push(`lookup ${id} ${o} ${t.join(',')}`) },
    addCodeSource: async (i) => { log.push(`add ${i.address} [${i.passage.replace(/\n/g, '|')}] ${i.note}`); return 'src1' },
    attachProposed: async (c, s, f) => { log.push(`attach ${c} ${s} ${f}`) },
    settle: async (c, v, r, a) => { log.push(`settle ${c} ${v} ${r} ${a.join(',')}`) },
  }
}

describe('evidencePassage', () => {
  it('keeps three lines before and two after, cut to the limit', () => {
    expect(evidencePassage('1\n2\n3\n4\n5\n6\n7\n8', 4, 5, 100)).toBe('2\n3\n4\n5\n6\n7')
    expect(evidencePassage('abcdef', 1, 1, 3)).toBe('abc')
    expect(evidencePassage(undefined, 1, 1, 3)).toBe('')
  })
})

describe('recordSearchResult', () => {
  it('notes a problem and gives could_not_check', async () => {
    const log: string[] = []
    const e = await recordSearchResult({ id: 'c1', verdict: 'x', reason: '', problem: 'boom', searched: ['q'], evidence: [] }, 'quote', ports(log))
    expect(e).toEqual({ claimId: 'c1', quote: 'quote', outcome: 'could_not_check', found: [], reason: 'boom' })
    expect(log).toEqual(['lookup c1 no_results q'])
  })
  it('says a claim not about the repository in its reason', async () => {
    const log: string[] = []
    const e = await recordSearchResult({ id: 'c1', verdict: 'not_about_code', reason: 'it is about cats', searched: [], evidence: [] }, 'q', ports(log))
    expect(e).toMatchObject({ outcome: 'no_source_found', reason: 'Not about this repository. it is about cats' })
  })
  it('keeps the lines found as sources, attaches them and settles the claim', async () => {
    const log: string[] = []
    const e = await recordSearchResult({ id: 'c1', verdict: 'supported', reason: 'ok', searched: [], evidence: [{ file: 'a.ts', from: 4, to: 4 }] }, 'q', ports(log))
    expect(e).toEqual({ claimId: 'c1', quote: 'q', outcome: 'supported', found: ['repo/a.ts'], reason: 'ok' })
    expect(log).toEqual(['add repo/a.ts [l2|l3|l4|l5|l6] Found in repo for this claim (lines 4-4).', 'attach c1 src1 a.ts', 'settle c1 supported ok src1'])
  })
})
