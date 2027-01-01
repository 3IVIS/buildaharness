import { describe, it, expect } from 'vitest'
import {
  assertPublicHttpUrl,
  createUrlProvenance,
  createWebTools,
  UpstreamServerError,
  fetchTextSafely,
  PrivateNetworkTargetError,
  UnsupportedContentTypeError,
  type DnsResolver,
} from './web'

// Credentialed URLs, non-80/443 ports, raw IP literals, and fetchTextSafely's content-type, size, status and time bounds.
// aielia's web-tools.test.ts and fetch-guard-parity.test.ts cover the address table.

function fakeDns(map: Record<string, string[]>): DnsResolver {
  return async (hostname: string) => map[hostname] ?? []
}

describe('assertPublicHttpUrl — W2 hardening', () => {
  it('rejects a URL carrying credentials', async () => {
    await expect(assertPublicHttpUrl('http://user:pass@example.com/', fakeDns({}))).rejects.toThrow(PrivateNetworkTargetError)
  })

  it('rejects a non-standard port', async () => {
    await expect(assertPublicHttpUrl('http://example.com:22/', fakeDns({}))).rejects.toThrow(PrivateNetworkTargetError)
  })

  it('allows explicit default ports 80 and 443', async () => {
    await expect(assertPublicHttpUrl('http://example.com:80/', fakeDns({ 'example.com': ['93.184.216.34'] }))).resolves.toBeUndefined()
    await expect(assertPublicHttpUrl('https://example.com:443/', fakeDns({ 'example.com': ['93.184.216.34'] }))).resolves.toBeUndefined()
  })

  it('rejects a raw IP literal target even when the address is public — a hostname is required', async () => {
    await expect(assertPublicHttpUrl('http://93.184.216.34/', fakeDns({}))).rejects.toThrow(PrivateNetworkTargetError)
  })
})

describe('assertPublicHttpUrl — resolved-address range coverage', () => {
  const rejected = [
    '::ffff:7f00:1', // IPv4-mapped loopback in the hex form URL/DNS libraries emit
    '::ffff:127.0.0.1',
    '::ffff:a9fe:a9fe', // mapped 169.254.169.254
    '::7f00:1', // IPv4-compatible loopback
    '64:ff9b::7f00:1', // NAT64 loopback
    'fe90::1', // link-local fe80::/10 beyond fe80:
    'febf::1',
    'fd12::1',
    'ff02::1', // multicast
    '100.64.0.1', // carrier-grade NAT
    '198.18.0.1',
    '224.0.0.1',
    '0.0.0.0',
  ]
  for (const address of rejected) {
    it(`rejects a hostname resolving to ${address}`, async () => {
      await expect(assertPublicHttpUrl('http://h.example/', fakeDns({ 'h.example': [address] }))).rejects.toThrow(PrivateNetworkTargetError)
    })
  }
  it('still accepts public IPv4 and IPv6 resolutions', async () => {
    await expect(assertPublicHttpUrl('http://h.example/', fakeDns({ 'h.example': ['93.184.216.34', '2606:2800:220:1:248:1893:25c8:1946'] }))).resolves.toBeUndefined()
    await expect(assertPublicHttpUrl('http://h.example/', fakeDns({ 'h.example': ['::ffff:5db8:d822'] }))).resolves.toBeUndefined()
  })
})

function textResponse(body: string, init: { status?: number; headers?: Record<string, string> } = {}): Response {
  return new Response(body, { status: init.status ?? 200, headers: init.headers })
}

describe('fetchTextSafely', () => {
  const publicDns = fakeDns({ 'public.example': ['93.184.216.34'], 'public2.example': ['93.184.216.35'] })

  it('returns the body text and final URL for a public target', async () => {
    const fetchImpl = (async () => textResponse('hello world')) as typeof fetch
    const result = await fetchTextSafely({ url: 'http://public.example/', resolve: publicDns, fetch: fetchImpl })
    expect(result).toEqual({ text: 'hello world', finalUrl: 'http://public.example/', status: 200, truncated: false })
  })

  it('gives a web page as readable text, so the character cap is spent on the page and not on its scripts and styles', async () => {
    const html = `<!doctype html><html><head><title>Guide</title><style>${'.a{color:red}'.repeat(3000)}</style><script>var x=${JSON.stringify('z'.repeat(5000))}</script></head><body><nav><a href="/">Home</a></nav><main><h1>Guide</h1><p>The answer is <b>42</b>.</p></main></body></html>`
    const fetchImpl = (async () => new Response(html, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } })) as typeof fetch
    const result = await fetchTextSafely({ url: 'http://public.example/', resolve: publicDns, fetch: fetchImpl, maxBytes: 200_000 })
    expect(result.text.replace(/[*_]/g, '')).toContain('The answer is 42.')
    expect(result.text).not.toMatch(/<style|<script|color:red|zzzz/)
    expect(result.truncated).toBe(false)
  })

  it('rejects a response whose body looks binary regardless of a missing/wrong content-type header', async () => {
    const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34])
    const fetchImpl = (async () => new Response(pdfBytes, { status: 200 })) as typeof fetch
    await expect(fetchTextSafely({ url: 'http://public.example/', resolve: publicDns, fetch: fetchImpl })).rejects.toThrow(UnsupportedContentTypeError)
  })

  it('accepts a JSON body even when mislabeled, since sniffing shows it is text-like', async () => {
    const fetchImpl = (async () =>
      new Response('{"ok":true}', { status: 200, headers: { 'content-type': 'application/octet-stream' } })) as typeof fetch
    const result = await fetchTextSafely({ url: 'http://public.example/', resolve: publicDns, fetch: fetchImpl })
    expect(result.text).toBe('{"ok":true}')
  })

  it('reads text that starts far into a large page', async () => {
    const html = `<html><body><div class="menu-wrap">${'<i></i>'.repeat(10)}<!--${'x'.repeat(150_000)}--></div><main><h1>Olives</h1><p>EUR 5.89</p></main></body></html>`
    const fetchImpl = (async () => new Response(html, { headers: { 'content-type': 'text/html' } })) as typeof fetch
    const result = await fetchTextSafely({ url: 'http://public.example/', resolve: publicDns, fetch: fetchImpl })
    expect(result.text).toContain('EUR 5.89')
    expect(result.truncated).toBe(false)
  })

  it('truncates the body when it exceeds the byte cap, marking the result truncated', async () => {
    const fetchImpl = (async () => textResponse('y'.repeat(1000))) as typeof fetch
    const result = await fetchTextSafely({ url: 'http://public.example/', resolve: publicDns, fetch: fetchImpl, maxBytes: 100 })
    expect(result.truncated).toBe(true)
    expect(result.text.length).toBeLessThan(1000)
  })

  it('re-checks the guard on redirect and rejects a hop to a private target', async () => {
    const dns = fakeDns({ 'public.example': ['93.184.216.34'], 'internal.example': ['10.0.0.1'] })
    const fetchImpl = (async () => textResponse('', { status: 302, headers: { location: 'http://internal.example/secret' } })) as typeof fetch
    await expect(fetchTextSafely({ url: 'http://public.example/', resolve: dns, fetch: fetchImpl })).rejects.toThrow(PrivateNetworkTargetError)
  })

  it('asks the fetch implementation not to follow redirects itself (the Tauri http plugin ignores redirect: manual)', async () => {
    let seen: Record<string, unknown> | undefined
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      seen = init as Record<string, unknown>
      return textResponse('hello')
    }) as unknown as typeof fetch
    await fetchTextSafely({ url: 'http://public.example/', resolve: publicDns, fetch: fetchImpl })
    expect(seen?.redirect).toBe('manual')
    expect(seen?.maxRedirections).toBe(0)
  })

  it('gives up after too many redirects', async () => {
    const fetchImpl = (async () => textResponse('', { status: 302, headers: { location: 'http://public.example/' } })) as typeof fetch
    await expect(fetchTextSafely({ url: 'http://public.example/', resolve: publicDns, fetch: fetchImpl, maxRedirects: 2 })).rejects.toThrow('Too many redirects')
  })

  it('times out a hung request', async () => {
    const fetchImpl = ((_url: string, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
      })) as unknown as typeof fetch
    await expect(fetchTextSafely({ url: 'http://public.example/', resolve: publicDns, fetch: fetchImpl, timeoutMs: 20 })).rejects.toThrow('Timed out fetching')
  })

  it('times out a body that stalls after the headers arrived', async () => {
    const stalled = new ReadableStream<Uint8Array>({ start(c) { c.enqueue(new TextEncoder().encode('partial')) } })
    const fetchImpl = (async () => new Response(stalled, { status: 200, headers: { 'content-type': 'text/plain' } })) as typeof fetch
    await expect(fetchTextSafely({ url: 'http://public.example/', resolve: publicDns, fetch: fetchImpl, timeoutMs: 50 })).rejects.toThrow(/Timed out/)
  })

  it('cannot be bypassed by an unrecognized options field (e.g. a future skipLocalGuard sentinel) — the guard always runs', async () => {
    const internalDns = fakeDns({ 'internal.example': ['10.0.0.1'] })
    const fetchImpl = (async () => textResponse('should never be reached')) as typeof fetch
    const optionsWithSentinel = { url: 'http://internal.example/', resolve: internalDns, fetch: fetchImpl, skipLocalGuard: true } as Parameters<
      typeof fetchTextSafely
    >[0]
    await expect(fetchTextSafely(optionsWithSentinel)).rejects.toThrow(PrivateNetworkTargetError)
  })
})

describe('fetchTextSafely — status, caps and options', () => {
  const resolve = fakeDns({ 'public.example': ['93.184.216.34'] })
  const url = 'http://public.example/'

  it('throws UpstreamServerError for a 5xx and returns a 4xx page as content', async () => {
    await expect(fetchTextSafely({ url, resolve, fetch: async () => textResponse('down', { status: 503 }) })).rejects.toBeInstanceOf(UpstreamServerError)
    await expect(fetchTextSafely({ url, resolve, fetch: async () => textResponse('gone', { status: 404 }) })).resolves.toMatchObject({ text: 'gone', status: 404 })
  })

  it('marks character truncation in the text and the flag, and sends the given User-Agent', async () => {
    let agent: string | null = null
    const result = await fetchTextSafely({
      url, resolve, maxChars: 10, userAgent: 'x/1',
      fetch: async (_url, init) => { agent = new Headers(init?.headers).get('user-agent'); return textResponse('y'.repeat(30)) },
    })
    expect(result.truncated).toBe(true)
    expect(result.text).toContain('truncated at 10 characters')
    expect(agent).toBe('x/1')
  })

  it('stops when the caller aborts', async () => {
    const controller = new AbortController()
    const hung = (async (_url: unknown, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
      controller.abort()
    })) as typeof fetch
    await expect(fetchTextSafely({ url, resolve, fetch: hung, signal: controller.signal })).rejects.toThrow(/abort/i)
  })

  it('refuses loopback names under localhost and with a trailing dot', async () => {
    for (const target of ['http://api.localhost/', 'http://localhost./']) {
      await expect(assertPublicHttpUrl(target, async () => ['93.184.216.34'])).rejects.toThrow(PrivateNetworkTargetError)
    }
  })
})

describe('createWebTools and createUrlProvenance', () => {
  it('applies allowUrl on top of the address check', async () => {
    const provenance = createUrlProvenance()
    provenance.rememberFrom('read http://public.example/a, please')
    const tools = createWebTools({
      search: async () => [],
      resolve: async () => ['93.184.216.34'],
      fetch: async () => textResponse('page'),
      allowUrl: (url) => provenance.isUserAuthored(url),
    })
    await expect(tools.execute('fetch_url', { url: 'http://public.example/a' })).resolves.toBe('page')
    await expect(tools.execute('fetch_url', { url: 'http://public.example/b' })).rejects.toThrow('not allowed')
    await expect(tools.execute('web_search', { query: 'q' })).resolves.toBe('No results found.')
  })
})
