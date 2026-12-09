// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { createMemoryApp } from './app'
import { sharedSecretAuthorizer } from './authorize'
import { InMemoryMemoryStore } from './store'

const req = (headers: Record<string, string>) => new Request('http://x/memory/status', { headers })

describe('sharedSecretAuthorizer', () => {
  const authorize = sharedSecretAuthorizer({ secret: 's3cret' })

  it('accepts the secret with an owner and returns that owner', () => {
    expect(authorize(req({ 'x-memory-service-key': 's3cret', 'x-memory-owner': 'org1:alice' }))).toEqual({ userId: 'org1:alice' })
  })

  it('refuses a wrong, missing or differently sized secret, and a missing owner', () => {
    expect(authorize(req({ 'x-memory-service-key': 'nope!!', 'x-memory-owner': 'o:u' }))).toBeNull()
    expect(authorize(req({ 'x-memory-service-key': 's3cret' }))).toBeNull()
    expect(authorize(req({ 'x-memory-owner': 'o:u' }))).toBeNull()
    expect(authorize(req({ 'x-memory-service-key': 's3cret-and-more', 'x-memory-owner': 'o:u' }))).toBeNull()
  })

  it('has configurable header names and refuses an empty secret', () => {
    const custom = sharedSecretAuthorizer({ secret: 'k', secretHeader: 'X-Key', ownerHeader: 'X-Who' })
    expect(custom(req({ 'x-key': 'k', 'x-who': 'a:b' }))).toEqual({ userId: 'a:b' })
    expect(() => sharedSecretAuthorizer({ secret: '' })).toThrow()
  })

  it('serves the app: 401 without it, the owner\'s own memory with it', async () => {
    const app = createMemoryApp({ store: new InMemoryMemoryStore(), authorize, env: {} })
    expect((await app.fetch(req({}))).status).toBe(401)
    const ok = await app.fetch(req({ 'x-memory-service-key': 's3cret', 'x-memory-owner': 'o:u' }))
    expect(ok.status).toBe(200)
    expect(await ok.json()).toEqual({ off: false, write_gate: false, audit_log: false, write_mode: 'staged', budget_chars: 4000 })
  })

  it('an authorizer that throws is a 500, never an open door', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const app = createMemoryApp({ store: new InMemoryMemoryStore(), authorize: () => { throw new Error('auth backend down') }, env: {} })
    const res = await app.fetch(req({}))
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ detail: 'Internal Server Error' })
    log.mockRestore()
  })
})
