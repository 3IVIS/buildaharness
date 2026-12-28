import { describe, expect, it, vi } from 'vitest'
import { exchangeOpenRouterCode, openRouterKeyPageUrl, readOpenRouterReturn, startOpenRouterConnect } from './openrouter-connect'

const callbackUrl = 'https://app.test/write/'
const start = () => startOpenRouterConnect({ callbackUrl, limitUsd: 5, keyLabel: 'App', now: 1000 })
const answer = (status: number, body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status }))

describe('startOpenRouterConnect', () => {
  it('asks for a key with an S256 challenge of the verifier it keeps, a state, and the limit and name to prefill', async () => {
    const { url, pending } = await start()
    const u = new URL(url)
    expect(u.origin + u.pathname).toBe('https://openrouter.ai/auth')
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(pending.verifier)))
    expect(u.searchParams.get('code_challenge')).toBe(btoa(String.fromCharCode(...digest)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''))
    expect(u.searchParams.get('code_challenge_method')).toBe('S256')
    expect(u.searchParams.get('callback_url')).toBe(callbackUrl)
    expect(u.searchParams.get('state')).toBe(pending.state)
    expect(u.searchParams.get('limit')).toBe('5')
    expect(u.searchParams.get('key_label')).toBe('App')
    expect(url).not.toContain(pending.verifier)
    expect(pending.verifier).toMatch(/^[\w-]{43}$/)
  })
  it('is new every time', async () => {
    const [a, b] = [await start(), await start()]
    expect(a.pending.verifier).not.toBe(b.pending.verifier)
    expect(a.pending.state).not.toBe(b.pending.state)
  })
})

describe('readOpenRouterReturn', () => {
  it('gives the code with its verifier when the state matches, and takes both out of the query', async () => {
    const { pending } = await start()
    const r = readOpenRouterReturn({ callbackUrl, query: `?x=1&code=abc&state=${pending.state}` }, pending, 2000)
    expect(r).toEqual({ result: { kind: 'code', code: 'abc', verifier: pending.verifier }, query: '?x=1' })
  })
  it('refuses a wrong or missing state', async () => {
    const { pending } = await start()
    for (const query of ['?code=abc&state=orc.other', '?code=abc']) {
      const r = readOpenRouterReturn({ callbackUrl, query }, pending, 2000)
      expect(r).toMatchObject({ result: { kind: 'failed', reason: 'mismatch' }, query: '' })
    }
  })
  it('says cancelled when the person comes back with nothing, and refused on an error', async () => {
    const { pending } = await start()
    expect(readOpenRouterReturn({ callbackUrl, query: '' }, pending, 2000).result).toMatchObject({ reason: 'cancelled' })
    expect(readOpenRouterReturn({ callbackUrl, query: '?error=access_denied' }, pending, 2000)).toMatchObject({ result: { reason: 'refused' }, query: '' })
    expect(readOpenRouterReturn({ callbackUrl, query: '' }, pending, 1000 + 2 * 3_600_000).result).toEqual({ kind: 'none' })
  })
  it('does not use an answer this tab did not ask for, and leaves other codes alone', async () => {
    const { pending } = await start()
    expect(readOpenRouterReturn({ callbackUrl, query: '?code=abc&state=orc.x' }, undefined)).toMatchObject({ result: { reason: 'unstarted' }, query: '' })
    expect(readOpenRouterReturn({ callbackUrl, query: '?code=abc&state=xyz' }, undefined)).toEqual({ result: { kind: 'none' }, query: '?code=abc&state=xyz' })
    expect(readOpenRouterReturn({ callbackUrl: 'https://app.test/chat/', query: '' }, pending).result).toEqual({ kind: 'none' })
  })
})

describe('exchangeOpenRouterCode', () => {
  it('posts the code and verifier and returns the key', async () => {
    const fetchImpl = answer(200, { key: 'sk-or-v1-abc' })
    await expect(exchangeOpenRouterCode('c', 'v', { fetchImpl })).resolves.toBe('sk-or-v1-abc')
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://openrouter.ai/api/v1/auth/keys')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body as string)).toEqual({ code: 'c', code_verifier: 'v', code_challenge_method: 'S256' })
  })
  it('explains a refusal, a server error, an answer with no key and an unreachable service', async () => {
    await expect(exchangeOpenRouterCode('c', 'v', { fetchImpl: answer(403, {}) })).rejects.toThrow('10 minutes')
    await expect(exchangeOpenRouterCode('c', 'v', { fetchImpl: answer(500, {}) })).rejects.toThrow('error 500')
    await expect(exchangeOpenRouterCode('c', 'v', { fetchImpl: answer(200, {}) })).rejects.toThrow('without a key')
    await expect(exchangeOpenRouterCode('c', 'v', { fetchImpl: vi.fn(async () => { throw new TypeError('offline') }) })).rejects.toThrow('could not be reached')
  })
})

it('links to the key page by the hash of the key', async () => {
  expect(await openRouterKeyPageUrl('abc')).toBe('https://openrouter.ai/keys/ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
})
