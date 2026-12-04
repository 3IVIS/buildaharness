import { describe, expect, it } from 'vitest'
import { acceptHeldText, fetchSourceText, receiveSourceText, type HeldSource } from './source-intake'
import { fingerprintPassage } from './source-passages'

const messages = { notReadable: 'not readable', unavailable: 'no reader', noText: 'no text' }
const readable = (s: { address?: string }): boolean => !!s.address
const src = (over: Partial<HeldSource> = {}): HeldSource => ({ id: 's1', kind: 'web', address: 'https://e.com', freshness: 'unchecked', ...over })

describe('fetchSourceText', () => {
  it('refuses a source that cannot be read and one with no reader', async () => {
    expect(await fetchSourceText({}, { isReadable: readable, maxChars: 10, messages })).toEqual({ status: 'not_a_link', reason: 'not readable' })
    expect(await fetchSourceText({ address: 'x' }, { isReadable: readable, maxChars: 10, messages })).toEqual({ status: 'unavailable', reason: 'no reader' })
  })

  it('fetches the mapped address, makes it readable, cuts and trims', async () => {
    const seen: string[] = []
    const r = await fetchSourceText({ address: 'a' }, { isReadable: readable, fetchAddress: (a) => `raw:${a}`, toReadable: (raw) => `  ${raw.toUpperCase()}  `, maxChars: 8, fetchWeb: async (u) => { seen.push(u); return 'abcdefghijkl' }, messages })
    expect(seen).toEqual(['raw:a'])
    expect(r).toEqual({ status: 'text', text: 'ABCDEF' })
  })

  it('reports an error or an empty page as unreachable', async () => {
    expect(await fetchSourceText({ address: 'a' }, { isReadable: readable, maxChars: 10, fetchWeb: async () => { throw new Error('boom') }, messages })).toEqual({ status: 'unreachable', reason: 'boom' })
    expect(await fetchSourceText({ address: 'a' }, { isReadable: readable, maxChars: 10, fetchWeb: async () => '  ', messages })).toEqual({ status: 'unreachable', reason: 'no text' })
  })
})

describe('receiveSourceText', () => {
  const ports = (saved: { source: HeldSource; assessed?: string }[], assessed = { assessed: 'meta', impacts: ['i'] }) => ({
    now: () => 'T',
    save: async (source: HeldSource, a?: string) => { saved.push({ source, assessed: a }) },
    assess: async () => assessed,
  })

  it('stores the first text as the passage', async () => {
    const saved: { source: HeldSource }[] = []
    const r = await receiveSourceText(src(), 'hello', ports(saved))
    expect(r).toEqual({ status: 'read', impacts: [] })
    expect(saved[0].source).toMatchObject({ passage: 'hello', freshness: 'current', readAt: 'T', fingerprint: fingerprintPassage('hello') })
  })

  it('keeps a same text current and clears a held one', async () => {
    const saved: { source: HeldSource }[] = []
    const s = src({ passage: 'hello', fingerprint: fingerprintPassage('hello'), freshness: 'current', fetchedPassage: 'old' })
    const r = await receiveSourceText(s, 'hello', ports(saved))
    expect(r.status).toBe('unchanged')
    expect(saved[0].source.fetchedPassage).toBeUndefined()
  })

  it('holds a different text and returns the judged impacts, keeping the passage', async () => {
    const saved: { source: HeldSource; assessed?: string }[] = []
    const s = src({ passage: 'hello', fingerprint: fingerprintPassage('hello'), freshness: 'current' })
    const r = await receiveSourceText(s, 'other', ports(saved))
    expect(r).toEqual({ status: 'changed', impacts: ['i'] })
    expect(saved[0]).toMatchObject({ assessed: 'meta', source: { passage: 'hello', fetchedPassage: 'other', freshness: 'changed' } })
  })
})

describe('acceptHeldText', () => {
  it('moves the held text into the passage', () => {
    const r = acceptHeldText(src({ passage: 'a', fetchedPassage: 'b' }), 'T')
    expect(r.ok && r.source).toMatchObject({ passage: 'b', fetchedPassage: undefined, freshness: 'current', fingerprint: fingerprintPassage('b') })
    expect(acceptHeldText(src(), 'T')).toEqual({ ok: false })
    expect(acceptHeldText(undefined, 'T')).toEqual({ ok: false })
  })
})
