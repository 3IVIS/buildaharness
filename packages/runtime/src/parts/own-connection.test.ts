import { describe, expect, it } from 'vitest'
import { cleanConnection, clearConnection, connectionConfigKeys, loadConnection, saveConnection, webProxyOf, type ConnectionStorage } from './own-connection'

const memory = (): ConnectionStorage & { data: Map<string, string> } => {
  const data = new Map<string, string>()
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) }
}

describe('own connection', () => {
  it('cleans on the way in and needs a key, or an address for a proxy', () => {
    expect(cleanConnection({ provider: 'openai', apiKey: ' ' })).toBeUndefined()
    expect(cleanConnection({ provider: 'nope', apiKey: 'k' })).toBeUndefined()
    expect(cleanConnection({ provider: 'proxy', modelUrl: 'https://p.test//' })).toMatchObject({ provider: 'proxy', apiKey: '', modelUrl: 'https://p.test' })
    expect(cleanConnection({ provider: 'anthropic', apiKey: ' k ', pagesUrl: 'https://x.test/' })).toMatchObject({ apiKey: 'k', pagesUrl: 'https://x.test' })
  })
  it('stores under the given key, ignores damage and never saves an unusable one', () => {
    const s = memory()
    saveConnection(s, 'k', { provider: 'openai', apiKey: '' })
    expect(s.data.size).toBe(0)
    saveConnection(s, 'k', { provider: 'openai', apiKey: 'a' })
    expect(loadConnection(s, 'k')?.apiKey).toBe('a')
    s.data.set('k', '{nope')
    expect(loadConnection(s, 'k')).toBeUndefined()
    clearConnection(s, 'k')
    expect(s.data.size).toBe(0)
  })
  it('reports a storage that fails instead of throwing', () => {
    const failures: unknown[] = []
    saveConnection({ getItem: () => null, setItem: () => { throw new Error('full') }, removeItem: () => {} }, 'k', { provider: 'openai', apiKey: 'a' }, (e) => failures.push(e))
    expect(failures).toHaveLength(1)
  })
  it('turns a connection into config keys and finds the web proxy', () => {
    expect(connectionConfigKeys(undefined)).toEqual({})
    expect(connectionConfigKeys({ provider: 'proxy', apiKey: 't', modelUrl: 'https://m' })).toMatchObject({ llmBackend: 'proxy', proxyUrl: 'https://m', authToken: 't' })
    expect(connectionConfigKeys({ provider: 'openai', apiKey: 'a', pagesUrl: 'https://w' })).toMatchObject({ apiKey: 'a', webBackend: 'proxy', proxyUrl: 'https://w', authToken: '' })
    expect(webProxyOf(undefined, { webBackend: 'proxy', proxyUrl: 'https://d', authToken: 'x' })).toEqual({ url: 'https://d', token: 'x' })
    expect(webProxyOf(undefined, {})).toBeUndefined()
  })
})
