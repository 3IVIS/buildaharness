import type { DnsResolver } from '@buildaharness/runtime/web'

// Loaded lazily: node:dns exists in the Node server and, under nodejs_compat, in the Worker.
export const systemResolver: DnsResolver = async (hostname) => {
  const dns = await import('node:dns/promises')
  return (await dns.lookup(hostname, { all: true })).map((r) => r.address)
}
