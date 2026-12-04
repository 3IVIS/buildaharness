import { describe, expect, it } from 'vitest'
import { createConnectionSharing, type KeyValuePort } from './connection-sharing'
import { formatElapsed, isFirstRun, newId, readFlagPref, rememberedId, writeFlagPref } from './ui-prefs'

const memory = (): KeyValuePort & { data: Map<string, string> } => {
  const data = new Map<string, string>()
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) }
}
const broken: KeyValuePort = {
  getItem: () => {
    throw new Error('no storage')
  },
  setItem: () => {
    throw new Error('no storage')
  },
}
const make = (store: KeyValuePort) => createConnectionSharing({ store, chatKey: 'chat', otherKey: 'other', seededKey: 'seeded', providers: ['anthropic', 'openai'] })

describe('connection sharing', () => {
  it('copies a connection from the chat side once, and not again', () => {
    const store = memory()
    store.data.set('chat', JSON.stringify({ llmBackend: 'openai', apiKey: ' k ', braveApiKey: 'b' }))
    const sharing = make(store)
    expect(sharing.connectionFromChatOnce()).toEqual({ provider: 'openai', apiKey: 'k', searchKey: 'b', githubToken: undefined })
    expect(store.data.get('seeded')).toBe('1')
    expect(sharing.connectionFromChatOnce()).toBeUndefined()
  })

  it('a proxy provider is copied with its address, and the address of a direct provider is for pages', () => {
    const sharing = make(memory())
    expect(sharing.connectionFromChat({ llmBackend: 'proxy', proxyUrl: 'https://m/', authToken: 't' })).toMatchObject({ provider: 'proxy', modelUrl: 'https://m', apiKey: 't' })
    expect(sharing.connectionFromChat({ llmBackend: 'openai', apiKey: 'k', webBackend: 'proxy', proxyUrl: 'https://w/', authToken: 'wt' })).toMatchObject({ pagesUrl: 'https://w', pagesToken: 'wt' })
    expect(sharing.connectionFromChat({ llmBackend: 'unknown', apiKey: 'k' })).toBeUndefined()
    expect(sharing.connectionFromChat(undefined)).toBeUndefined()
  })

  it('seeds the chat side from the other, never over a connection it has', () => {
    const store = memory()
    store.data.set('other', JSON.stringify({ provider: 'openai', apiKey: 'k', pagesUrl: 'https://w', githubToken: 'g', searchKey: 's' }))
    const sharing = make(store)
    sharing.seedChatFromOther()
    expect(JSON.parse(store.data.get('chat')!)).toEqual({ llmBackend: 'openai', apiKey: 'k', webBackend: 'proxy', proxyUrl: 'https://w', authToken: '', githubToken: 'g', braveApiKey: 's' })
    const kept = memory()
    kept.data.set('chat', JSON.stringify({ apiKey: 'own' }))
    kept.data.set('other', JSON.stringify({ provider: 'openai', apiKey: 'k' }))
    make(kept).seedChatFromOther()
    expect(JSON.parse(kept.data.get('chat')!)).toEqual({ apiKey: 'own' })
  })

  it('never throws into the caller when the store fails', () => {
    const sharing = make(broken)
    expect(sharing.connectionFromChatOnce()).toBeUndefined()
    expect(() => sharing.seedChatFromOther()).not.toThrow()
    expect(() => sharing.markShared()).not.toThrow()
  })
})

describe('ui prefs', () => {
  it('a flag is remembered as 1 or 0, and a failing store reads as off', () => {
    const store = memory()
    expect(readFlagPref(store, 'k')).toBe(false)
    writeFlagPref(store, 'k', true)
    expect(store.data.get('k')).toBe('1')
    expect(readFlagPref(store, 'k')).toBe(true)
    writeFlagPref(store, 'k', false)
    expect(store.data.get('k')).toBe('0')
    expect(readFlagPref(broken, 'k')).toBe(false)
    expect(() => writeFlagPref(broken, 'k', true)).not.toThrow()
  })

  it('an id is made once and kept; a failing store gives a fresh one each time', () => {
    const store = memory()
    const first = rememberedId(store, 'id')
    expect(rememberedId(store, 'id')).toBe(first)
    expect(store.data.get('id')).toBe(first)
    let n = 0
    expect(rememberedId(broken, 'id', () => `x${n++}`)).toBe('x0')
    expect(rememberedId(broken, 'id', () => `x${n++}`)).toBe('x1')
    expect(newId()).not.toBe(newId())
  })

  it('the first run is when nothing is chosen and nothing is pinned', () => {
    const chosen = ['llmBackend', 'apiKey'] as const
    const pinnedKeys = ['llmBackend', 'proxyUrl'] as const
    expect(isFirstRun({}, new Set(), chosen, pinnedKeys)).toBe(true)
    expect(isFirstRun({ apiKey: 'k' }, new Set(), chosen, pinnedKeys)).toBe(false)
    expect(isFirstRun({}, new Set(['proxyUrl']), chosen, pinnedKeys)).toBe(false)
  })

  it('elapsed seconds read as m:ss', () => {
    expect(formatElapsed(0)).toBe('0:00')
    expect(formatElapsed(65)).toBe('1:05')
  })
})
