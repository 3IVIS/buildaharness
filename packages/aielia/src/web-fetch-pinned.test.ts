import { createServer, type Server } from 'node:http'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { executeWebTool } from './web-tools.js'
import { createPinnedFetch, PrivateNetworkTargetError } from './web-fetch-core.js'
// @ts-expect-error -- plain .mjs server script without type declarations
import { createPinnedFetch as createMcpPinnedFetch } from './file-tools-mcp-server.mjs'

describe.each([
  ['web-fetch-core', createPinnedFetch],
  ['file-tools-mcp-server', createMcpPinnedFetch as typeof createPinnedFetch],
])('%s connect-time address check', (_name, create) => {
  let server: Server | undefined
  afterEach(() => { server?.close(); server = undefined })
  let hits = 0
  const listen = async () => {
    hits = 0
    server = createServer((req, res) => { hits++; res.writeHead(200, { 'content-type': 'text/plain' }); res.end(`host ${req.headers.host}`) })
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve))
    return (server!.address() as { port: number }).port
  }

  it('sends nothing when the address at connect time is not public', async () => {
    const port = await listen()
    await expect(create({ resolve: async () => ['127.0.0.1'] })(`http://h.example:${port}/`)).rejects.toThrow(/private\/loopback\/link-local/)
    expect(hits).toBe(0)
  })

  it('connects to the address the resolver returned, keeping the Host header', async () => {
    const port = await listen()
    const response = await create({ resolve: async () => ['127.0.0.1'], isBlocked: () => false })(`http://h.example:${port}/`)
    expect(await response.text()).toBe(`host h.example:${port}`)
  })
})

describe('PrivateNetworkTargetError', () => {
  it('is what the connect-time check throws', async () => {
    await expect(createPinnedFetch({ resolve: async () => ['10.0.0.1'] })('http://h.example/')).rejects.toBeInstanceOf(PrivateNetworkTargetError)
  })
})

describe('fetch_url with no transport supplied (the command line)', () => {
  it('connects through the pinned transport: a name that changes its answer reaches nothing', async () => {
    const answers = [['93.184.216.34'], ['127.0.0.1']]
    const platform = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('the platform fetch must not be used'))
    await expect(
      executeWebTool({ search: async () => [], dns: async () => answers.shift() ?? ['127.0.0.1'] }, 'fetch_url', { url: 'http://h.example/' }),
    ).rejects.toThrow(/private\/loopback\/link-local/)
    expect(platform).not.toHaveBeenCalled()
    platform.mockRestore()
  })
})
