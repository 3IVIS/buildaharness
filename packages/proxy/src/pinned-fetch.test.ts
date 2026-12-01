import { createServer, type Server } from 'node:http'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createPinnedFetch } from './pinned-fetch'
import { PrivateNetworkTargetError } from './web-fetch-core'
import { fetchTextRejectingServerErrors, setWebFetchTransport } from './web-fetch'

describe('connect-time address check', () => {
  let server: Server | undefined
  afterEach(() => { server?.close(); server = undefined; setWebFetchTransport(undefined) })
  let hits = 0
  const listen = async () => {
    hits = 0
    server = createServer((_req, res) => { hits++; res.writeHead(200, { 'content-type': 'text/plain' }); res.end('ok') })
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve))
    return (server!.address() as { port: number }).port
  }

  it('sends nothing when the address at connect time is not public', async () => {
    const port = await listen()
    await expect(createPinnedFetch({ resolve: async () => ['127.0.0.1'] })(`http://h.example:${port}/`)).rejects.toBeInstanceOf(PrivateNetworkTargetError)
    expect(hits).toBe(0)
  })

  it('connects to the address the resolver returned', async () => {
    const port = await listen()
    const response = await createPinnedFetch({ resolve: async () => ['127.0.0.1'], isBlocked: () => false })(`http://h.example:${port}/`)
    expect(await response.text()).toBe('ok')
  })

  it('/web/fetch uses the transport the Node entry point installs', async () => {
    const transport = vi.fn(async () => new Response('page', { headers: { 'content-type': 'text/plain' } }))
    setWebFetchTransport(transport)
    await expect(fetchTextRejectingServerErrors('http://h.example/', { dns: async () => ['93.184.216.34'] })).resolves.toMatchObject({ text: 'page' })
    expect(transport).toHaveBeenCalledOnce()
  })
})
