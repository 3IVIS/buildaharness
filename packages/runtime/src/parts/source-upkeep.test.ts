import { describe, expect, it } from 'vitest'
import { findCandidates, importPage, importTextFile, keepSourceLines, recheckFolderSources, recheckSources } from './source-upkeep'

const words = { badAddress: 'bad', noReader: 'no reader', couldNotRead: (m: string) => `read: ${m}`, noText: 'no text' }
const pagePorts = (over: Record<string, unknown> = {}) => {
  const log: string[] = []
  return {
    log,
    ports: {
      isAddress: (a: string) => a.startsWith('http'), fetchWeb: async (u: string) => `PAGE(${u})`, fetchAddress: (u: string) => `raw:${u}`, toArticle: (t: string, a: string) => ({ title: `T ${a}`, markdown: t }), maxHtmlChars: 100, maxTextChars: 12, maxTitleChars: 6, maxPassageChars: 8,
      create: async (t: string, m: string) => { log.push(`create:${t}|${m}`); return 'a1' }, addSource: async (id: string, s: { address: string; passage: string }) => void log.push(`source:${id}|${s.address}|${s.passage}`), words, ...over,
    },
  }
}

const WEB = { kind: 'web', address: 'u' }

describe('source upkeep', () => {
  it('imports a page: fetches the raw address, cuts the text, keeps the address as a source', async () => {
    const { ports, log } = pagePorts()
    expect(await importPage(' http://x ', ports)).toEqual({ ok: true, id: 'a1', cutAt: 12 })
    expect(log).toEqual(['create:T http|PAGE(raw:htt', 'source:a1|http://x|PAGE(raw'])
  })
  it('refuses a bad address, no reader, a failed read and an empty page', async () => {
    expect(await importPage('x', pagePorts().ports)).toEqual({ ok: false, reason: 'bad' })
    expect(await importPage('http://x', pagePorts({ fetchWeb: undefined }).ports)).toEqual({ ok: false, reason: 'no reader' })
    expect(await importPage('http://x', pagePorts({ fetchWeb: async () => { throw new Error('boom') } }).ports)).toEqual({ ok: false, reason: 'read: boom' })
    expect(await importPage('http://x', pagePorts({ toArticle: () => ({ title: 't', markdown: ' ' }) }).ports)).toEqual({ ok: false, reason: 'no text' })
  })
  it('opens a file, naming it by its own name when the title is long or the same', async () => {
    const log: string[] = []
    const ports = { supported: (n: string) => n.endsWith('.md'), toArticle: (_t: string, n: string) => ({ title: n === 'a.md' ? 'a.md' : 'Short', markdown: 'body' }), maxHtmlChars: 50, maxTextChars: 50, maxTitleChars: 10, create: async (t: string) => { log.push(t); return 'id' }, words: { unsupported: 'no', noText: 'empty' } }
    await importTextFile('a.md', 'x', ports)
    await importTextFile('b.md', 'x', ports)
    expect(log).toEqual(['a', 'Short'])
    expect(await importTextFile('c.exe', 'x', ports)).toEqual({ ok: false, reason: 'no' })
  })
  it('keeps lines of a stored file, narrowing but not widening', async () => {
    const taken: unknown[] = []
    const ports = { kinds: ['code', 'upload', 'web'], isReadable: () => false, fetchAddress: () => '', maxChars: 100, slice: (f: string, r: { start: number; end: number }) => f.split('\n').slice(r.start - 1, r.end).join('\n'), take: async (n: unknown, p: string) => void taken.push([n, p]), words: { wrongKind: 'kind', noReader: 'reader', dropAgain: 'drop', notInText: 'none' } }
    expect(await keepSourceLines({ kind: 'upload', passage: 'a\nb\nc' }, { start: 2, end: 3 }, ports)).toEqual({ ok: true })
    expect(taken[0]).toEqual([{ kind: 'upload', passage: 'a\nb\nc', lines: { start: 2, end: 3 }, fetchedPassage: undefined }, 'b\nc'])
    expect(await keepSourceLines({ kind: 'upload', passage: 'b', lines: { start: 2, end: 2 } }, { start: 1, end: 3 }, ports)).toEqual({ ok: false, reason: 'drop' })
    expect(await keepSourceLines({ kind: 'upload', passage: 'a' }, undefined, ports)).toEqual({ ok: true })
    expect(await keepSourceLines({ kind: 'note' }, undefined, ports)).toEqual({ ok: false, reason: 'kind' })
    expect(await keepSourceLines({ kind: 'upload', passage: 'a' }, { start: 9, end: 9 }, ports)).toEqual({ ok: false, reason: 'none' })
  })
  it('reads a linked source again through the reader, and reports a failure', async () => {
    const readable = { isReadable: () => true, fetchAddress: () => 'u', kinds: ['web'], maxChars: 5, slice: (f: string) => f, take: async () => {}, words: { wrongKind: 'k', noReader: 'reader', dropAgain: 'd', notInText: 'none' } }
    expect(await keepSourceLines(WEB, { start: 1, end: 1 }, { ...readable })).toEqual({ ok: false, reason: 'reader' })
    expect(await keepSourceLines(WEB, { start: 1, end: 1 }, { ...readable, fetchWeb: async () => { throw new Error('down') } })).toEqual({ ok: false, reason: 'down' })
    expect(await keepSourceLines(WEB, { start: 1, end: 1 }, { ...readable, fetchWeb: async () => '  hello world' })).toEqual({ ok: true })
  })
  it('rechecks the readable sources up to the limit and tallies', async () => {
    const sources = Array.from({ length: 5 }, (_, i) => ({ id: `s${i}`, address: `u${i}` }))
    const status: Record<string, string> = { s0: 'read', s1: 'unchanged', s2: 'changed', s3: 'unreachable' }
    const t = await recheckSources(sources, { isReadable: () => true, hasReader: true, read: async (id) => status[id] ?? 'x', limit: 4 })
    expect(t).toEqual({ read: 1, unchanged: 1, changed: ['u2'], unreachable: ['u3'], skipped: 1 })
    expect(await recheckSources(sources, { isReadable: (s) => s.id !== 's0', hasReader: false, read: async () => 'read' })).toMatchObject({ read: 0, skipped: 4 })
  })
  it('rechecks folder files: gone ones reported, changed ones listed', async () => {
    const r = await recheckFolderSources([{ address: 'f/a' }, { address: 'f/b' }, { address: 'g/c' }], { pathOf: (s) => (s.address?.startsWith('f/') ? s.address.slice(2) : undefined), read: async (p) => (p === 'a' ? 'text' : undefined), offer: async () => 'changed' })
    expect(r).toEqual({ unchanged: 0, changed: ['f/a'], missing: ['f/b'] })
  })
  it('finds candidates, leaving out held pages, and says why not', async () => {
    const ports = { search: async () => [1, 2], queryFor: (q: string) => q.toUpperCase(), have: new Set<unknown>(), usable: (r: unknown[]) => r.map(String), words: { noClaim: (id: string) => `no ${id}`, noSearch: 'no search' } }
    expect(await findCandidates({ quote: 'q' }, 'k1', ports)).toEqual({ status: 'found', results: ['1', '2'] })
    expect(await findCandidates(undefined, 'k1', ports)).toEqual({ status: 'failed', results: [], reason: 'no k1' })
    expect(await findCandidates({ quote: 'q' }, 'k1', { ...ports, search: undefined })).toEqual({ status: 'unavailable', results: [], reason: 'no search' })
    expect(await findCandidates({ quote: 'q' }, 'k1', { ...ports, search: async () => { throw new Error('x') } })).toEqual({ status: 'failed', results: [], reason: 'x' })
  })
})
