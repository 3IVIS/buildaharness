import { describe, expect, it } from 'vitest'
import { InMemoryAdapter } from '../memory/in-memory'
import { addNewById, appendBlock, renameSectionHeading, searchQueryFor, usableSearchResults, clipLabel, clipText, createMemoryAdapterTextStore, createMemoryTextStore, isHttpAddress, nextNumberedId, updateRecordParts, writeInTurn, refuseRemovedSaves, RecordRemovedError } from './text-store'

interface B { text: string; tags: string[] }
interface R { id: string; title: string }
const refOf = (id: string, b: B): R => ({ id, title: b.text })

describe('text store', () => {
  it('memory store copies bundles in and out, lists refs and clears everything', async () => {
    const s = createMemoryTextStore<B, R>(refOf)
    const b: B = { text: 'one', tags: [] }
    await s.save('a', b)
    b.tags.push('x')
    expect((await s.load('a'))?.tags).toEqual([])
    expect(await s.list()).toEqual([{ id: 'a', title: 'one' }])
    await s.setSetting('k', 1)
    await s.setSetting('k', undefined)
    expect(await s.getSetting('k')).toBeUndefined()
    await s.clearAll!()
    expect(await s.list()).toEqual([])
  })

  it('adapter store keeps an index, refuses a damaged record, and keeps settings apart', async () => {
    const memory = new InMemoryAdapter()
    const s = createMemoryAdapterTextStore<B, R, B>({ memory, namespace: 'w', recordWord: 'doc', serialize: (b) => b, read: (raw) => (typeof raw.text === 'string' ? { ok: true, bundle: raw } : { ok: false, reason: 'no text' }), refOf, unreadable: (id, r) => `Doc ${id}: ${r}` })
    await s.save('a', { text: 'one', tags: [] })
    await s.save('a', { text: 'two', tags: [] })
    await s.save('b', { text: 'b', tags: [] })
    expect(await s.list()).toEqual([{ id: 'a', title: 'two' }, { id: 'b', title: 'b' }])
    expect(await memory.get('w:doc:a')).toEqual({ text: 'two', tags: [] })
    await memory.set('w:doc:bad', { nope: 1 })
    await expect(s.load('bad')).rejects.toThrow('Doc bad: no text')
    expect(await s.load('missing')).toBeUndefined()
    await s.setSetting('k', 'v')
    expect(await memory.get('w:setting:k')).toBe('v')
    await s.remove('a')
    expect((await s.list()).map((r) => r.id)).toEqual(['b'])
  })

  it('numbers ids from the count, skipping taken ones', () => {
    expect(nextNumberedId([], (n) => `s${n}`)).toBe('s1')
    expect(nextNumberedId(['s1', 's3'], (n) => `s${n}`)).toBe('s4')
    expect(nextNumberedId(new Set(['s1', 's2']), (n) => `s${n}`)).toBe('s3')
    expect(nextNumberedId(['a', 'src3'], (n) => `src${n}`, 3)).toBe('src4')
  })

  it('knows web addresses, and clips', () => {
    expect(isHttpAddress('https://a.b/c')).toBe(true)
    expect(isHttpAddress('javascript:alert(1)')).toBe(false)
    expect(isHttpAddress('word')).toBe(false)
    expect(clipText('abcdef', 3)).toBe('abc…')
    expect(clipLabel('  a   b\nc ', 60)).toBe('a b c')
    expect(clipLabel('x'.repeat(70))).toBe(`${'x'.repeat(60)}…`)
  })

  it('writes to one record wait their turn; another record does not wait; a failure does not stop the next', async () => {
    const store = {}
    const log: string[] = []
    let open!: () => void
    const gate = new Promise<void>((r) => { open = r })
    const w1 = writeInTurn(store, 'a', async () => { log.push('1 start'); await gate; log.push('1 end') })
    const w2 = writeInTurn(store, 'a', async () => { log.push('2') })
    await writeInTurn(store, 'b', async () => { log.push('b') })
    expect(log).toEqual(['1 start', 'b'])
    open()
    await Promise.all([w1, w2])
    expect(log).toEqual(['1 start', 'b', '1 end', '2'])
    await expect(writeInTurn(store, 'a', async () => { throw new Error('x') })).rejects.toThrow('x')
    await expect(writeInTurn(store, 'a', async () => 'ok')).resolves.toBe('ok')
  })

  it('adds the new items of a three-way change and renames an id taken in between', () => {
    const renamed = new Map<string, string>()
    const out = addNewById([{ id: 'a' }, { id: 'c2' }], [{ id: 'a' }], [{ id: 'a' }, { id: 'c2' }], (_i, taken) => `c${taken.length + 1}`, renamed)
    expect(out.map((x) => x.id)).toEqual(['a', 'c2', 'c5'])
    expect(renamed.get('c2')).toBe('c5')
  })

  it('updates part of a record, merged, and skips a write that changes nothing', async () => {
    const s = createMemoryTextStore<B, R>(refOf)
    let saves = 0
    const counting = { ...s, save: async (id: string, b: B) => { saves++; return s.save(id, b) } }
    await s.save('a', { text: 'one', tags: ['x'] })
    const o = { pick: (b: B) => b.tags, put: (b: B, tags: string[]) => ({ ...b, tags }), merge: (cur: string[], next: string[]) => [...new Set([...cur, ...next])] }
    await updateRecordParts(counting, 'a', ['x'], o)
    expect(saves).toBe(0)
    await updateRecordParts(counting, 'a', ['y'], o)
    expect((await s.load('a'))?.tags).toEqual(['x', 'y'])
    await updateRecordParts(counting, 'gone', ['y'], o)
    expect(saves).toBe(1)
  })
})

describe('text service helpers', () => {
  it('renames a heading line only', () => {
    const md = '# One\n\ntext\n\n## Two\nbody'
    expect(renameSectionHeading(md, { level: 2, span: { start: 13 } }, '  New   name ')).toEqual({ ok: true, markdown: '# One\n\ntext\n\n## New name\nbody' })
    expect(renameSectionHeading(md, { level: 0, span: { start: 0 } }, 'x')).toEqual({ ok: false, code: 'opening' })
    expect(renameSectionHeading(md, { level: 1, span: { start: 0 } }, '   ')).toEqual({ ok: false, code: 'empty' })
  })
  it('appends a block after a blank line', () => {
    expect(appendBlock(undefined, ' a ')).toBe('a')
    expect(appendBlock('x\n', 'b')).toBe('x\n\nb')
    expect(appendBlock('x', '  ')).toBe('x')
  })
  it('builds a search query and keeps usable results', () => {
    expect(searchQueryFor('**Bold** `claim` [x]  here')).toBe('Bold claim x here')
    const r = usableSearchResults([{ title: 't', url: 'https://a', snippet: 's' }, { title: 't', url: 'ftp://b', snippet: 's' }, { title: 't', url: 'https://held', snippet: 's' }], new Set(['https://held']))
    expect(r.map((x) => x.url)).toEqual(['https://a'])
  })
})

describe('refuseRemovedSaves', () => {
  it('does not bring back a record removed elsewhere, and still saves new ones and its own', async () => {
    const shared = createMemoryTextStore<{ text: string }, { id: string }>((id) => ({ id }))
    const tab = refuseRemovedSaves(shared)
    await tab.save('a', { text: 'one' })
    await shared.remove('a')
    await expect(tab.save('a', { text: 'back' })).rejects.toBeInstanceOf(RecordRemovedError)
    expect(await shared.load('a')).toBeUndefined()
    await tab.save('b', { text: 'new' })
    await tab.remove('b')
    await tab.save('b', { text: 'again' })
    expect(await shared.load('b')).toEqual({ text: 'again' })
  })
})
