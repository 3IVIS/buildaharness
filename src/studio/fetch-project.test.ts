import { describe, expect, it } from 'vitest'
import { fetchProject } from './fetch-project'

const answer = (body: BodyInit | null, init: ResponseInit = {}): typeof fetch => (async () => new Response(body, init)) as typeof fetch

describe('fetching a project from a link', () => {
  it('returns the bytes of the file', async () => {
    const r = await fetchProject('https://example.com/app.bah', answer(new Uint8Array([1, 2, 3])))
    expect(r.ok && Array.from(r.bytes)).toEqual([1, 2, 3])
  })

  it('refuses what is not an address, and a plain http address that is not on this machine', async () => {
    expect((await fetchProject('not a link', answer(null))).ok).toBe(false)
    const http = await fetchProject('http://example.com/app.bah', answer(new Uint8Array([1])))
    expect(!http.ok && http.message).toContain('Only https')
    expect((await fetchProject('http://localhost:8080/app.bah', answer(new Uint8Array([1])))).ok).toBe(true)
  })

  it('says so in words when the server answers with an error, cannot be reached, or sends too much', async () => {
    const notFound = await fetchProject('https://example.com/x.bah', answer('no', { status: 404 }))
    expect(!notFound.ok && notFound.message).toContain('404')
    const blocked = await fetchProject('https://example.com/x.bah', (async () => { throw new TypeError('Failed to fetch') }) as typeof fetch)
    expect(!blocked.ok && blocked.message).toContain('does not allow other sites')
    const big = await fetchProject('https://example.com/x.bah', answer(new Uint8Array([1]), { headers: { 'content-length': String(64 * 1024 * 1024) } }))
    expect(!big.ok && big.message).toContain('larger than a project')
  })

  it('sends no credentials with the request', async () => {
    let seen: RequestInit | undefined
    await fetchProject('https://example.com/app.bah', (async (_u: unknown, init?: RequestInit) => ((seen = init), new Response(new Uint8Array([1])))) as typeof fetch)
    expect(seen?.credentials).toBe('omit')
  })
})
