// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { request as httpRequest } from 'node:http'
import { serve } from '@hono/node-server'
import app from './index'
import { signToken } from './auth'
import { signFetchTag } from './web-fetch-tag'
import { clientKey, resetWebRateLimitState } from './rate-limit'
import { setWebFetchTransport } from './web-fetch'

vi.mock('./dns', () => ({ systemResolver: async () => ['93.184.216.34'] }))

const SECRET = 'test-proxy-secret-12345'
const HOSTED = 'https://myaielia.com'
const VARS = ['PROXY_SECRET', 'ANONYMOUS_WEB_ORIGINS', 'BRAVE_API_KEY', 'AUTH_FAILS_PER_HOUR', 'WEB_PER_IP_REQUESTS_PER_HOUR', 'WEB_HOST_REQUESTS_PER_HOUR', 'TRUST_PROXY_HEADERS', 'TRUST_CF_CONNECTING_IP']

beforeEach(() => {
  resetWebRateLimitState()
  for (const v of VARS) delete process.env[v]
  process.env.PROXY_SECRET = SECRET
  process.env.ANONYMOUS_WEB_ORIGINS = HOSTED
  vi.spyOn(console, 'log').mockImplementation(() => undefined)
})

afterEach(() => {
  for (const v of VARS) delete process.env[v]
  setWebFetchTransport(undefined)
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function post(path: string, body: unknown, headers: Record<string, string> = {}) {
  return app.request(path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) })
}
const anon = (ip: string) => ({ Origin: HOSTED, 'cf-connecting-ip': ip })

async function withServer(fn: (port: number) => Promise<void>): Promise<void> {
  const server = serve({ fetch: app.fetch, port: 0 })
  await new Promise((r) => server.on('listening', r))
  try {
    await fn((server.address() as { port: number }).port)
  } finally {
    server.close()
  }
}

describe('IPv6 clients are counted by /64', () => {
  it('cuts IPv6 to the /64 and leaves IPv4 alone', () => {
    expect(clientKey('2001:db8:1:2:aaaa:bbbb:cccc:dddd')).toBe('2001:db8:1:2::/64')
    expect(clientKey('2001:DB8:0001:0002::1')).toBe('2001:db8:1:2::/64')
    expect(clientKey('fe80::1%eth0')).toBe('fe80:0:0:0::/64')
    expect(clientKey('::ffff:192.0.2.7')).toBe('192.0.2.7')
    expect(clientKey('192.0.2.7')).toBe('192.0.2.7')
    expect(clientKey('unknown')).toBe('unknown')
  })

  it('gives one /64 one allowance on /web/*, and another /64 its own', async () => {
    process.env.WEB_PER_IP_REQUESTS_PER_HOUR = '2'
    const statuses = []
    for (const n of [1, 2, 3]) statuses.push((await post('/web/search', {}, anon(`2001:db8:1:1::${n}`))).status)
    expect(statuses).toEqual([400, 400, 429])
    expect((await post('/web/search', {}, anon('2001:db8:1:2::1'))).status).toBe(400)
  })

  it('gives one /64 one allowance of failed logins', async () => {
    process.env.AUTH_FAILS_PER_HOUR = '1'
    const guess = (ip: string) => post('/auth/token', { secret: 'wrong' }, { 'cf-connecting-ip': ip })
    expect((await guess('2001:db8:9:9::1')).status).toBe(401)
    expect((await guess('2001:db8:9:9::2')).status).toBe(429)
  })
})

describe('request body limits', () => {
  const big = JSON.stringify({ secret: 'x'.repeat(20_000) })

  it('refuses an oversized body on the token and web routes', async () => {
    expect((await post('/auth/token', big)).status).toBe(413)
    for (const path of ['/web/search', '/web/fetch', '/web/grant']) expect((await post(path, big, anon('1.1.1.1'))).status).toBe(413)
  })

  it('takes a chat request far above the small limit, after checking the token', async () => {
    const body = { model: 'none', padding: 'x'.repeat(1_000_000) }
    expect((await post('/llm/chat', body)).status).toBe(401)
    expect((await post('/llm/chat', body, { Authorization: `Bearer ${await signToken(SECRET)}` })).status).toBe(400)
  })

  it('on the Node server, refuses a large body with or without Content-Length and keeps serving', async () => {
    await withServer(async (port) => {
      const send = (chunked: boolean) =>
        new Promise<number>((done, fail) => {
          const req = httpRequest({ port, path: '/auth/token', method: 'POST', headers: { 'content-type': 'application/json', ...(chunked ? {} : { 'content-length': String(big.length) }) } }, (res) => {
            res.resume()
            done(res.statusCode ?? 0)
          })
          req.on('error', fail)
          req.write(big)
          req.end()
        })
      expect(await send(false)).toBe(413)
      expect(await send(true)).toBe(413)
      const ok = await fetch(`http://127.0.0.1:${port}/auth/token`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ secret: SECRET }) })
      expect(ok.status).toBe(200)
    })
  })

  it('on the Node server, still reads a chunked body that is within the limit', async () => {
    await withServer(async (port) => {
      const status = await new Promise<number>((done, fail) => {
        const req = httpRequest({ port, path: '/auth/token', method: 'POST', headers: { 'content-type': 'application/json' } }, (res) => {
          res.resume()
          done(res.statusCode ?? 0)
        })
        req.on('error', fail)
        req.write('{"secret":')
        req.end(`${JSON.stringify(SECRET)}}`)
      })
      expect(status).toBe(200)
    })
  })
})

describe('cf-connecting-ip on Node', () => {
  async function statuses(env: Record<string, string>): Promise<number[]> {
    Object.assign(process.env, env, { AUTH_FAILS_PER_HOUR: '1' })
    const out: number[] = []
    await withServer(async (port) => {
      for (const ip of ['198.51.100.1', '198.51.100.2']) {
        const res = await fetch(`http://127.0.0.1:${port}/auth/token`, { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip, 'x-real-ip': '203.0.113.5' }, body: '{"secret":"wrong"}' })
        out.push(res.status)
      }
    })
    return out
  }

  it('is ignored by default and behind a plain reverse proxy', async () => {
    expect(await statuses({})).toEqual([401, 429])
    resetWebRateLimitState()
    expect(await statuses({ TRUST_PROXY_HEADERS: '1' })).toEqual([401, 429])
  })

  it('is trusted when the operator says the server is behind Cloudflare', async () => {
    expect(await statuses({ TRUST_CF_CONNECTING_IP: '1' })).toEqual([401, 401])
  })
})

describe('failed-login throttle', () => {
  const guess = (secret: string) => post('/auth/token', { secret }, { 'cf-connecting-ip': '192.0.2.1' })

  it('holds against concurrent guesses', async () => {
    const statuses = (await Promise.all(Array.from({ length: 200 }, () => guess('wrong')))).map((r) => r.status)
    expect(statuses.filter((s) => s === 401)).toHaveLength(10)
    expect(statuses.filter((s) => s === 429)).toHaveLength(190)
  })

  it('does not count successful logins', async () => {
    process.env.AUTH_FAILS_PER_HOUR = '2'
    for (let n = 0; n < 5; n++) expect((await guess(SECRET)).status).toBe(200)
    expect((await guess('wrong')).status).toBe(401)
    expect((await guess('wrong')).status).toBe(401)
    expect((await guess(SECRET)).status).toBe(429)
  })
})

describe('per-host throttle', () => {
  const fetchVia = async (url: string, ip = '192.0.2.1') => post('/web/fetch', { url, fetchTag: await signFetchTag(url, SECRET) }, anon(ip))

  function stubUpstream(): string[] {
    const seen: string[] = []
    setWebFetchTransport((async (input: Parameters<typeof fetch>[0]) => {
      const url = new URL(String(input))
      seen.push(url.hostname)
      const to = url.searchParams.get('to')
      return to ? new Response(null, { status: 302, headers: { location: to } }) : new Response('ok', { headers: { 'content-type': 'text/plain' } })
    }) as typeof fetch)
    return seen
  }

  it('counts the destination of a redirect', async () => {
    process.env.WEB_HOST_REQUESTS_PER_HOUR = '2'
    const seen = stubUpstream()
    const statuses = []
    for (const n of [1, 2, 3, 4]) statuses.push((await fetchVia(`https://r${n}.example/?to=https://victim.example/`, `192.0.2.${n}`)).status)
    expect(statuses).toEqual([200, 200, 429, 429])
    expect(seen.filter((h) => h === 'victim.example')).toHaveLength(2)
  })

  it('treats trailing dots as the same host', async () => {
    process.env.WEB_HOST_REQUESTS_PER_HOUR = '1'
    stubUpstream()
    expect((await fetchVia('https://victim.example/')).status).toBe(200)
    expect((await fetchVia('https://victim.example./')).status).toBe(429)
    const res = await fetchVia('https://VICTIM.example../')
    expect(res.status).toBe(429)
    expect(res.headers.get('Retry-After')).toBeTruthy()
  })
})

describe('the shared BRAVE_API_KEY', () => {
  function stubBrave(): string[] {
    const keys: string[] = []
    vi.stubGlobal('fetch', async (_url: unknown, init?: RequestInit) => {
      keys.push(new Headers(init?.headers).get('X-Subscription-Token') ?? '')
      return new Response(JSON.stringify({ web: { results: [] } }), { headers: { 'content-type': 'application/json' } })
    })
    return keys
  }

  it('is never spent by an anonymous request, however the Origin was set', async () => {
    process.env.BRAVE_API_KEY = 'shared'
    const keys = stubBrave()
    expect((await post('/web/search', { query: 'q' }, anon('192.0.2.1'))).status).toBe(400)
    expect((await post('/web/search', { query: 'q', braveApiKey: '  ' }, anon('192.0.2.1'))).status).toBe(400)
    expect(keys).toEqual([])
  })

  it('still serves anonymous visitors with their own key, and token holders with the shared one', async () => {
    process.env.BRAVE_API_KEY = 'shared'
    const keys = stubBrave()
    expect((await post('/web/search', { query: 'q', braveApiKey: 'mine' }, anon('192.0.2.1'))).status).toBe(200)
    expect((await post('/web/search', { query: 'q' }, { Authorization: `Bearer ${await signToken(SECRET)}` })).status).toBe(200)
    expect(keys).toEqual(['mine', 'shared'])
  })
})

describe('Docker build', () => {
  it('copies every runtime source file the server bundle imports', () => {
    const packages = resolve(__dirname, '../..')
    const patterns = [...readFileSync(join(packages, 'proxy/Dockerfile'), 'utf8').matchAll(/^COPY packages\/runtime\/(\S+) /gm)].map(
      (m) => new RegExp(`^runtime/${m[1].replace(/\./g, '\\.').replace(/\*/g, '[^/]*')}$`),
    )
    const needed = new Set<string>()
    const visit = (file: string): void => {
      // `import type` and `export type` are erased before bundling.
      for (const m of readFileSync(file, 'utf8').matchAll(/^(?:import|export)\s+(?!type\b)(?:[^'"]*?\sfrom\s+)?'([^']+)'/gm)) {
        const spec = m[1]
        const target = spec === '@buildaharness/runtime/web' ? join(packages, 'runtime/src/web.ts') : spec.startsWith('.') ? `${resolve(dirname(file), spec)}.ts` : undefined
        if (!target || !existsSync(target) || needed.has(target)) continue
        needed.add(target)
        visit(target)
      }
    }
    visit(join(packages, 'proxy/src/server.ts'))
    const runtime = [...needed].map((f) => relative(packages, f)).filter((f) => f.startsWith('runtime/'))
    expect(runtime).toContain('runtime/src/parts/untrusted-wrap.ts')
    expect(runtime.filter((f) => !patterns.some((p) => p.test(f)))).toEqual([])
  })
})
