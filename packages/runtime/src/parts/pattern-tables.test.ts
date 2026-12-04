import { describe, expect, it } from 'vitest'
import { compileField, compileJoinedSource, compileSource, compileSourceLists, compileStringLists, firstLanguageText, mergeKeywordTables, mergeWordSets, splitOnAny, testAny } from './pattern-tables'

const data = {
  en: { a: 'cat', list: [{ source: 'x+', reason: 'ex' }], one: { source: 'one', reason: 'first' }, words: ['a', 'b'], strs: ['p', 'q'], text: 'hello' },
  de: { a: 'katze', list: [{ source: 'y', reason: 'why' }], one: { source: 'eins', reason: 'second' }, words: ['b', 'c'], strs: ['r'], text: 'hallo' },
}

describe('pattern tables', () => {
  it('compiles one regex per language, case-insensitive by default', () => {
    const r = compileField(data, 'a')
    expect(r).toHaveLength(2)
    expect(testAny(r, 'A KATZE')).toBe(true)
    expect(compileField(data, 'a', 'g')[0]!.flags).toBe('g')
  })
  it('compiles source lists in language order and a source on its own', () => {
    expect(compileSourceLists(data, 'list').map((p) => p.reason)).toEqual(['ex', 'why'])
    expect(compileSource({ source: 'Z', reason: 'r' }).pattern.test('z')).toBe(true)
    expect(compileStringLists(data, 'strs').map((p) => p.source)).toEqual(['p', 'q', 'r'])
  })
  it('joins one source per language with the first reason', () => {
    const j = compileJoinedSource(data, 'one')
    expect(j.reason).toBe('first')
    expect(j.pattern.source).toBe('one|eins')
    expect(() => compileJoinedSource({} as typeof data, 'one')).toThrow('no languages')
    expect(firstLanguageText(data, 'text')).toBe('hello')
  })
  it('merges word sets and keyword tables', () => {
    expect([...mergeWordSets(data, 'words')]).toEqual(['a', 'b', 'c'])
    expect(mergeKeywordTables({ en: { k: ['a'], m: ['b'] }, de: { k: ['c'] } })).toEqual({ k: ['a', 'c'], m: ['b'] })
  })
  it('splits on every pattern in turn and trims', () => {
    expect(splitOnAny([/;/, / and /], ' a; b and c ;')).toEqual(['a', 'b', 'c'])
  })
})
