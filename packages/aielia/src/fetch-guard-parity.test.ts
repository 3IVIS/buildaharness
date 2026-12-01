// @vitest-environment node
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { assertPublicHttpUrl as core } from './web-fetch-core.js'
// @ts-expect-error -- plain .mjs server script without type declarations
import { assertPublicHttpUrl as mcp } from './file-tools-mcp-server.mjs'

// The copies of the fetch address check are kept in step by hand; this holds them to one behaviour. The proxy's copy
// runs the same cases in packages/proxy/src/fetch-guard-parity.test.ts.
type Check = (url: string, dns: (hostname: string) => Promise<string[]>) => Promise<void>

const { refusedUrls, refusedAddresses, acceptedAddresses } = JSON.parse(readFileSync(new URL('./fetch-guard-cases.json', import.meta.url), 'utf8')) as Record<string, string[]>

describe.each([
  ['web-fetch-core', core as Check],
  ['file-tools-mcp-server', mcp as Check],
])('%s address check', (_name, check) => {
  const resolvesTo = (...addresses: string[]) => async () => addresses

  it.each(refusedUrls)('refuses %s', async (url) => {
    await expect(check(url, resolvesTo('93.184.216.34'))).rejects.toThrow(/Refusing to fetch/)
  })

  it.each(refusedAddresses)('refuses a name resolving to %s', async (address) => {
    await expect(check('http://h.example/', resolvesTo('93.184.216.34', address))).rejects.toThrow(/Refusing to fetch/)
  })

  it.each(acceptedAddresses)('accepts a name resolving to %s', async (address) => {
    await expect(check('https://h.example/', resolvesTo(address))).resolves.toBeUndefined()
  })

  it('refuses a name that resolves to nothing', async () => {
    await expect(check('http://h.example/', resolvesTo())).rejects.toThrow(/Refusing to fetch/)
  })
})
