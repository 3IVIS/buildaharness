// @vitest-environment node
// The proxy's copy of the fetch address check, held to the cases the assistant's copies run.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { assertPublicHttpUrl as proxy } from './web-fetch-core'

type Check = (url: string, dns: (hostname: string) => Promise<string[]>) => Promise<void>

const { refusedUrls, refusedAddresses, acceptedAddresses } = JSON.parse(readFileSync(new URL('../../aielia/src/fetch-guard-cases.json', import.meta.url), 'utf8')) as Record<string, string[]>

describe.each([['proxy web-fetch-core', proxy as Check]])('%s address check', (_name, check) => {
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
