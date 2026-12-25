import { describe, expect, it } from 'vitest'
import { checkWebSearch, webSearchPatch } from './web-setup.js'

describe('web search setup', () => {
  it('uses the proxy in a browser tab and the direct route elsewhere', () => {
    expect(webSearchPatch(true)).toEqual({ enableWeb: true, webBackend: 'proxy' })
    expect(webSearchPatch(false)).toEqual({ enableWeb: true, webBackend: 'direct' })
  })

  it('reports a working search, an unreachable proxy and a refused key', async () => {
    expect(await checkWebSearch(async () => [{ title: 't', url: 'u', snippet: 's' }])).toEqual({ ok: true, message: 'Web search works (1 result for a test search).' })
    const unreachable = await checkWebSearch(async () => { throw new TypeError('Failed to fetch') }, { proxyUrl: 'http://localhost:8787' })
    expect(unreachable).toMatchObject({ ok: false, message: expect.stringContaining('http://localhost:8787') })
    const refused = await checkWebSearch(async () => { throw new Error('Brave web search failed with status 401') })
    expect(refused).toMatchObject({ ok: false, message: expect.stringContaining('401') })
  })
})
