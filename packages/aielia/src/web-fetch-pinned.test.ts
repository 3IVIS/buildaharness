import * as http from 'node:http'
import * as https from 'node:https'
import * as stream from 'node:stream'
import * as zlib from 'node:zlib'
import { createPinnedFetch, PrivateNetworkTargetError, type PinnedFetchOptions } from '@buildaharness/runtime/web'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { executeWebTool } from './web-tools.js'

const create = (options: PinnedFetchOptions) => createPinnedFetch({ http, https, zlib, stream }, options)

describe('connect-time address check', () => {
  let server: http.Server | undefined
  afterEach(() => { server?.close(); server = undefined })
  let hits = 0
  const listen = async () => {
    hits = 0
    server = http.createServer((req, res) => { hits++; res.writeHead(200, { 'content-type': 'text/plain' }); res.end(`host ${req.headers.host}`) })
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
    await expect(create({ resolve: async () => ['10.0.0.1'] })('http://h.example/')).rejects.toBeInstanceOf(PrivateNetworkTargetError)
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
