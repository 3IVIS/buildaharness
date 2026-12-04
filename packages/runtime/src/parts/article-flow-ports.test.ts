import { describe, expect, it } from 'vitest'
import { bindId, createRepoSessions, repoRecordPorts, repoSearchPorts, webVerifyPorts } from './article-flow-ports'

type R = { name: string; addressOf?: (f: string) => string }
describe('article_flow_ports', () => {
  it('keeps attached repositories per article, replacing by name', () => {
    const s = createRepoSessions<R, string>({ combine: (rs) => ({ name: rs.map((r) => r.name).join('+') }), buildIndex: async (r) => `idx:${r.name}` })
    s.attach('a', { name: 'x' })
    s.attach('a', { name: 'y' })
    s.attach('a', { name: 'x' })
    expect(s.names('a')).toEqual(['y', 'x'])
    expect(s.reader('a').name).toBe('y+x')
    s.detach('a', 'y')
    expect(s.reader('a').name).toBe('x')
    expect(s.count('b')).toBe(0)
  })
  it('builds an index once per reader until it is dropped', async () => {
    let built = 0
    const s = createRepoSessions<R, string>({ combine: (rs) => rs[0]!, buildIndex: async (r) => { built++; return `i${built}${r.name}` } })
    const r = { name: 'x' }
    expect(s.cachedIndex(r)).toBeUndefined()
    expect(await s.startIndex(r)).toBe('i1x')
    expect(await s.cachedIndex(r)).toBe('i1x')
    s.dropIndex(r)
    expect(s.cachedIndex(r)).toBeUndefined()
  })
  it('binds the id as the first argument', async () => {
    const calls: unknown[] = []
    const bound = bindId('art', { f: async (id: string, n: number) => void calls.push([id, n]) })
    await bound.f(3)
    expect(calls).toEqual([['art', 3]])
  })
  it('builds the repo search, record and web verify ports with the id bound', async () => {
    const s = createRepoSessions<R, { unreadable: number; listed: number; text(f: string): string }>({ combine: (rs) => rs[0]!, buildIndex: async () => ({ unreadable: 0, listed: 1, text: (f) => `T${f}` }) })
    s.attach('a', { name: 'repo' })
    const p = repoSearchPorts(s, 'a', { claimQuotes: async (ids) => ids.map((id) => ({ id, quote: 'q' })), search: async () => [], record: async () => ({ claimId: 'c', quote: 'q', outcome: 'x', found: [] }) })
    expect(p.reader().name).toBe('repo')
    const log: string[] = []
    const rec = repoRecordPorts('a', { name: 'repo' }, { text: (f) => `T${f}` }, 10, {
      setLookup: async (id) => void log.push(`lookup ${id}`), addCodeSource: async (id) => `s-${id}`, attachProposed: async (id, c) => void log.push(`att ${id} ${c}`), settle: async (id, c, v) => void log.push(`settle ${id} ${c} ${v}`),
    })
    expect(rec.addressOf('f.ts')).toBe('repo/f.ts')
    expect(rec.fileText('f')).toBe('Tf')
    await rec.setLookup('c', 'no_results', [])
    await rec.settle('c', 'supported', 'r', [])
    expect(log).toEqual(['lookup a', 'settle a c supported'])
    const web = webVerifyPorts('a', {
      claimQuote: async (id, c) => `${id}:${c}`, hasPassage: async () => true, canSearch: () => false, setLookup: async () => {}, findCandidates: async () => ({ status: 'found', results: [] }),
      addWebSource: async (id, u) => `${id}${u}`, readSource: async () => 'read', attachProposed: async () => {}, dropFound: async () => {}, check: async () => ({ checked: false }),
    })
    expect(await web.quoteOf('c1')).toBe('a:c1')
    expect(await web.addWebSource('/u')).toBe('a/u')
  })
})
