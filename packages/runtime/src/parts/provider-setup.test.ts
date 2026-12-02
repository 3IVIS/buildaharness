import { describe, expect, it, vi } from 'vitest'
import { checkApiKeyFormat, cleanApiKey, hasCredentials, isKeyMissing, requiresOwnKey, testApiKey, type KeyProvider } from './provider-setup'

const provider: KeyProvider = {
  name: 'Acme',
  rule: { prefix: 'ak-', rejects: [{ prefix: 'ak-old-', message: 'old key' }, { prefix: 'bk-' }], wrongMessage: 'Acme keys start with ak-.' },
  test: { url: 'https://acme.test/me', headers: { Authorization: 'Bearer {key}' } },
}
const GOOD = 'ak-abcdefghijklmnopqrstuvwxyz'

describe('provider setup', () => {
  it('cleans quotes and whitespace', () => expect(cleanApiKey(' "`k`" \n')).toBe('k'))
  it('checks the shape offline', () => {
    expect(checkApiKeyFormat(provider, GOOD)).toBeNull()
    expect(checkApiKeyFormat(provider, '')).toMatch(/Nothing/)
    expect(checkApiKeyFormat(provider, 'ak- x')).toMatch(/spaces/)
    expect(checkApiKeyFormat(provider, 'ak-short')).toMatch(/too short/)
    expect(checkApiKeyFormat(provider, 'zz-abcdefghijklmnopqrstuvwxyz')).toBe('Acme keys start with ak-.')
    expect(checkApiKeyFormat(provider, 'ak-old-abcdefghijklmnopqrstuvwxyz')).toBe('old key')
    expect(checkApiKeyFormat(provider, 'bk-abcdefghijklmnopqrstuvwxyz')).toBe('Acme keys start with ak-.')
  })
  const respond = (status: number) => vi.fn(async () => new Response('{}', { status })) as unknown as typeof fetch
  it('tests the key over the injected fetch', async () => {
    const f = respond(200)
    expect(await testApiKey(provider, GOOD, f)).toEqual({ status: 'valid' })
    const [url, init] = (f as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://acme.test/me')
    expect(init.headers).toEqual({ Authorization: `Bearer ${GOOD}` })
    expect((await testApiKey(provider, GOOD, respond(401))).status).toBe('invalid')
    expect((await testApiKey(provider, GOOD, respond(500))).status).toBe('unverified')
    const boom = vi.fn(async () => { throw new TypeError('offline') }) as unknown as typeof fetch
    expect((await testApiKey(provider, GOOD, boom)).status).toBe('unverified')
  })
  it('knows whether the credentials are there', () => {
    const fields = { a: 'apiKey', p: 'authToken' } as const
    expect(hasCredentials({ llmBackend: 'a', apiKey: ' k ' }, fields)).toBe(true)
    expect(hasCredentials({ llmBackend: 'a', apiKey: '  ' }, fields)).toBe(false)
    expect(hasCredentials({ llmBackend: 'p' }, fields)).toBe(false)
    expect(hasCredentials({ llmBackend: 'local' }, fields)).toBe(true)
  })
  it('asks for a key only in a build that requires one, outside the desktop app', () => {
    expect(requiresOwnKey({ FLAG: 'true' }, 'FLAG')).toBe(true)
    expect(requiresOwnKey({ FLAG: true }, 'FLAG')).toBe(false)
    expect(isKeyMissing(true, false, false)).toBe(true)
    expect(isKeyMissing(true, true, false)).toBe(false)
    expect(isKeyMissing(false, false, false)).toBe(false)
    expect(isKeyMissing(true, false, true)).toBe(false)
  })
})
