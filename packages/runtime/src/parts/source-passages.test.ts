import { describe, expect, it } from 'vitest'
import { acceptNewPassage, excerptFor, fingerprintPassage, parseLineRange, parseRepoFileLink, recheckPassage, renderSources, sliceLines, sourceKindForFile, withPassage, type PassageSource } from './source-passages'

const src = (over: Partial<PassageSource> = {}): PassageSource => ({ kind: 'web', address: 'https://a.example', freshness: 'unchecked', ...over })

describe('source passages', () => {
  it('the fingerprint is pinned (stored values must keep matching) and ignores white space', () => {
    expect(fingerprintPassage('The p99 was 18 ms.')).toBe(fingerprintPassage('  The   p99\nwas 18 ms. '))
    expect(fingerprintPassage('The p99 was 18 ms.')).toMatch(/^[0-9a-f]+$/)
    expect(fingerprintPassage('a')).not.toBe(fingerprintPassage('b'))
    expect(fingerprintPassage('The p99 was 18 ms.')).toBe('267dbacb54eaa')
  })
  it('line ranges: read the numbers only, slice 1-based and inclusive', () => {
    expect(parseLineRange('lines 40 to 60')).toEqual({ from: 40, to: 60 })
    expect(parseLineRange('L60-L40')).toEqual({ from: 40, to: 60 })
    expect(parseLineRange('7')).toEqual({ from: 7, to: 7 })
    expect(parseLineRange('1 2 3')).toBeUndefined()
    expect(sliceLines('a\nb\nc\nd', { from: 2, to: 3 })).toBe('b\nc')
    expect(excerptFor({ lines: { from: 2, to: 2 } }, 'a\nb\nc')).toBe('b')
    expect(excerptFor({}, 'a\nb')).toBe('a\nb')
  })
  it('repo links', () => {
    expect(parseRepoFileLink('https://github.com/o/r/blob/main/src/x.ts#L10-L20')).toEqual({ rawUrl: 'https://raw.githubusercontent.com/o/r/main/src/x.ts', path: 'src/x.ts', lines: { from: 10, to: 20 } })
    expect(parseRepoFileLink('http://github.com/o/r/blob/main/x')).toBeUndefined()
    expect(parseRepoFileLink('https://example.com/a')).toBeUndefined()
  })
  it('read, recheck (same, changed, unreachable) and accept', () => {
    const a = withPassage(src(), 'one\ntwo', 't1')
    expect(a).toMatchObject({ passage: 'one\ntwo', readAt: 't1', freshness: 'current' })
    expect(recheckPassage(a, { passage: 'one three' }, 't2').freshness).toBe('changed')
    expect(recheckPassage(a, { passage: 'one\ntwo' }, 't2')).toMatchObject({ freshness: 'current', readAt: 't2' })
    expect(recheckPassage(a, { unreachable: true }, 't2').freshness).toBe('unreachable')
    const b = acceptNewPassage(recheckPassage(a, { passage: 'new' }, 't2'), 'new', 't3')
    expect(b).toMatchObject({ passage: 'new', freshness: 'current', fingerprint: fingerprintPassage('new') })
    expect(withPassage(src({ lines: { from: 2, to: 2 } }), 'one\ntwo', 't').passage).toBe('two')
  })
  it('renders itself wrapped: outside text wrapped, own say-so not, tags in an address defanged, empty gives empty', () => {
    const out = renderSources([{ kind: 'web', address: 'https://a', passage: ' text ' }, { kind: 'say_so', passage: 'mine' }, { kind: 'web', passage: ' ' }])
    expect(out).toContain('Source 1 (web: https://a):\n<untrusted_external_content')
    expect(out).toContain('Source 2 (say_so):\nmine')
    expect(renderSources([{ kind: 'web' }])).toBe('')
    const long = renderSources([{ kind: 'say_so', passage: 'x'.repeat(5000) }], 100)
    expect(long).toContain('[... the rest of this source is not shown]')
  })
  it('file kinds', () => {
    expect(sourceKindForFile({ name: 'a.PDF' })).toBe('upload')
    expect(sourceKindForFile({ name: 'a.ts' })).toBe('code')
    expect(sourceKindForFile({ name: 'a.bin' })).toBeUndefined()
  })
})
