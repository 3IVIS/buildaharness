// @vitest-environment node
import { createServer, type Server } from 'node:http'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { BUILT_IN_TOOLS } from './built-ins'
import { createFetchTool } from './built-ins'
import { PrivateAddressError } from './address-guard'

const builtIn = BUILT_IN_TOOLS.find((t) => t.name === 'fetch')!

describe('built-in fetch address rules', () => {
  let server: Server | undefined
  afterEach(() => {
    vi.unstubAllGlobals()
    server?.close()
    server = undefined
  })
  const listen = async (handler: Parameters<typeof createServer>[1]) => {
    server = createServer(handler)
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve))
    return (server!.address() as { port: number }).port
  }

  it.each([
    'http://127.0.0.1/',
    'http://localhost:8000/',
    'http://api.localhost/',
    'http://10.0.0.8/',
    'http://192.168.1.1/',
    'http://169.254.169.254/latest',
    'http://2130706433/',
    'http://[::1]/',
    'http://[::ffff:10.0.0.1]/',
    'http://[fd00::1]/',
  ])('refuses %s without sending anything', async (url) => {
    const fetchMock = vi.fn(async () => new Response('ok'))
    vi.stubGlobal('fetch', fetchMock)
    await expect(builtIn.execute({ url })).rejects.toBeInstanceOf(PrivateAddressError)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('refuses a name that resolves to a local address', async () => {
    const fetchImpl = vi.fn(async () => new Response('ok'))
    const tool = createFetchTool({ fetchImpl, resolve: async () => ['93.184.216.34', '10.1.2.3'] })
    await expect(tool.execute({ url: 'https://h.example/' })).rejects.toBeInstanceOf(PrivateAddressError)
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('allows public names, public literal addresses and other ports', async () => {
    const fetchImpl = vi.fn(async () => new Response('{"a":1}'))
    const tool = createFetchTool({ fetchImpl, resolve: async () => ['93.184.216.34'] })
    await expect(tool.execute({ url: 'https://h.example:8443/x' })).resolves.toEqual({ status: 200, data: { a: 1 } })
    await expect(tool.execute({ url: 'http://93.184.216.34/' })).resolves.toEqual({ status: 200, data: { a: 1 } })
  })

  it('checks every redirect target, and applies the usual method and header rules', async () => {
    const seen: { url: string; method?: string; body: unknown; auth: string | null }[] = []
    const to = (status: number, location: string) => new Response(null, { status, headers: { location } })
    const replies = [to(303, 'https://other.example/next'), new Response('done'), to(302, 'http://127.0.0.1/')]
    const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      seen.push({ url: String(url), method: init?.method, body: init?.body, auth: new Headers(init?.headers).get('authorization') })
      return replies.shift()!
    })
    const tool = createFetchTool({ fetchImpl, resolve: async () => ['93.184.216.34'] })
    await expect(tool.execute({ url: 'https://h.example/', method: 'POST', body: 'x', headers: { Authorization: 'k' } })).resolves.toEqual({ status: 200, data: 'done' })
    expect(seen[1]).toEqual({ url: 'https://other.example/next', method: 'GET', body: undefined, auth: null })
    await expect(tool.execute({ url: 'https://h.example/' })).rejects.toBeInstanceOf(PrivateAddressError)
    expect(fetchImpl).toHaveBeenCalledTimes(3)
  })

  it('checks redirects with the platform transport too, outside a page', async () => {
    const replies = [new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/' } })]
    const fetchMock = vi.fn(async () => replies.shift()!)
    vi.stubGlobal('fetch', fetchMock)
    await expect(builtIn.execute({ url: 'https://h.example/' })).rejects.toBeInstanceOf(PrivateAddressError)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('can be opted out of by a host that needs local addresses', async () => {
    const port = await listen((_req, res) => res.end('local'))
    await expect(createFetchTool({ allowLocalAddresses: true }).execute({ url: `http://127.0.0.1:${port}/` })).resolves.toEqual({ status: 200, data: 'local' })
  })
})
