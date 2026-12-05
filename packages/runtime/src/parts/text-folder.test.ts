import { describe, expect, it } from 'vitest'
import { defineTextFolder } from './text-folder'

interface Src { id: string; passage?: string; fp?: string }
interface Meta { v: number; sources: Src[] }
const fmt = defineTextFolder<Meta, Src, { at: string }>({
  textPath: 't.md',
  metaPath: 't.json',
  sourcesOf: (m) => m.sources,
  withSources: (m, sources) => ({ ...m, sources }),
  passageOf: (s) => s.passage,
  withoutPassage: ({ passage: _p, ...rest }) => rest,
  withPassage: (s, passage) => ({ ...s, passage }),
  hadPassage: (s) => s.fp !== undefined,
  readMeta: (raw) => (raw && typeof raw === 'object' && 'v' in raw ? { ok: true, meta: raw as Meta } : { ok: false, reason: 'bad meta' }),
  readVersion: (raw, path) => (raw && typeof (raw as { at?: unknown }).at === 'string' ? { ok: true, version: raw as { at: string } } : { ok: false, reason: `${path} is not readable.` }),
})

describe('text folder', () => {
  const bundle = { markdown: '# Hi', meta: { v: 1, sources: [{ id: 's1', passage: 'text', fp: 'x' }, { id: 's2' }] }, snapshots: [{ at: 'a' }, { at: 'b' }] }
  it('writes passages and versions to their own files and reads them back', () => {
    const folder = fmt.serialize(bundle)
    expect(Object.keys(folder)).toEqual(['t.md', 'sources/s1.txt', 't.json', 'versions/0001.json', 'versions/0002.json'])
    expect(folder['sources/s1.txt']).toBe('text')
    expect(JSON.parse(folder['t.json']).sources[0]).toEqual({ id: 's1', fp: 'x' })
    expect(fmt.load(folder)).toEqual({ ok: true, bundle })
  })
  it('refuses with a reason and loads nothing partly', () => {
    const folder = fmt.serialize(bundle)
    const { 't.md': _t, ...noText } = folder
    expect(fmt.load(noText)).toEqual({ ok: false, reason: 'The folder has no t.md.' })
    expect(fmt.load({ ...folder, 't.json': '{' })).toEqual({ ok: false, reason: 't.json is not valid JSON.' })
    const { 'sources/s1.txt': _s, ...noPassage } = folder
    expect(fmt.load(noPassage)).toEqual({ ok: false, reason: 'Stored source passages are missing: sources/s1.txt.' })
    expect(fmt.load({ ...folder, 'versions/0002.json': '{"x":1}' })).toEqual({ ok: false, reason: 'versions/0002.json is not readable.' })
    expect(fmt.load({ ...folder, 'versions/0001.json': 'no' })).toEqual({ ok: false, reason: 'versions/0001.json is not valid JSON.' })
  })
})
