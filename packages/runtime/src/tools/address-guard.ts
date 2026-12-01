// Address rules for the built-in fetch tool: no loopback, private or link-local targets. The same rules as
// the assistant's fetch (packages/aielia/src/web-fetch-core.ts), kept in step by hand; this one also allows
// literal public addresses and any port, which the built-in tool has always accepted.
//
// This package also runs in browsers, so it holds no Node code: what is checked depends on what the host passes.
// With nothing passed, only the written host is checked. A host that can resolve names passes `resolve` (and, to
// connect to exactly the checked address, a `fetchImpl` that does so); redirects are then checked one by one.

export class PrivateAddressError extends Error {
  constructor(public readonly requestedUrl: string, public readonly detail: string) {
    super(`Refusing to fetch "${requestedUrl}": ${detail}. A host that needs local addresses can register createFetchTool({ allowLocalAddresses: true }).`)
    this.name = 'PrivateAddressError'
  }
}

/** Resolves a host name to its addresses. */
export type AddressResolver = (hostname: string) => Promise<string[]>

function stripBrackets(hostname: string): string {
  return hostname.replace(/^\[/, '').replace(/\]$/, '')
}

function isLiteralIpAddress(hostname: string): boolean {
  return /^\d+\.\d+\.\d+\.\d+$/.test(hostname) || hostname.includes(':')
}

function isPrivateIPv4(ip: string): boolean {
  const parts = ip.split('.').map(Number)
  if (parts.length !== 4 || parts.some((p) => Number.isNaN(p) || p < 0 || p > 255)) return false
  const [a, b] = parts
  if (a === 127) return true // loopback
  if (a === 10) return true // RFC1918
  if (a === 172 && b >= 16 && b <= 31) return true // RFC1918
  if (a === 192 && b === 168) return true // RFC1918
  if (a === 169 && b === 254) return true // link-local, includes the 169.254.169.254 cloud metadata endpoint
  if (a === 100 && b >= 64 && b <= 127) return true // carrier-grade NAT (100.64.0.0/10), also used for some cloud-internal services
  if (a === 192 && b === 0 && parts[2] === 0) return true // 192.0.0.0/24 IETF protocol assignments
  if (a === 198 && (b === 18 || b === 19)) return true // benchmarking (198.18.0.0/15)
  if (a >= 224) return true // multicast, reserved, broadcast
  if (a === 0) return true // "this network"
  return false
}

/** Expands an IPv6 literal (without brackets/zone) into its eight 16-bit groups, or null if it is not a valid IPv6 address. */
function ipv6Groups(ip: string): number[] | null {
  let text = ip
  const v4 = /(\d+\.\d+\.\d+\.\d+)$/.exec(text)
  if (v4) {
    const octets = v4[1].split('.').map(Number)
    if (octets.some((o) => o > 255)) return null
    text = `${text.slice(0, -v4[1].length)}${((octets[0] << 8) | octets[1]).toString(16)}:${((octets[2] << 8) | octets[3]).toString(16)}`
  }
  const halves = text.split('::')
  if (halves.length > 2) return null
  const head = halves[0] === '' ? [] : halves[0].split(':')
  const tail = halves.length === 2 && halves[1] !== '' ? halves[1].split(':') : []
  const missing = 8 - head.length - tail.length
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null
  const groups = [...head, ...Array<string>(halves.length === 2 ? missing : 0).fill('0'), ...tail].map((g) => parseInt(g, 16))
  if (groups.length !== 8 || groups.some((g) => Number.isNaN(g) || g < 0 || g > 0xffff)) return null
  return groups
}

function isPrivateIPv6(ip: string): boolean {
  const normalized = ip.toLowerCase().split('%')[0]
  const groups = ipv6Groups(normalized)
  // Unparseable: refuse rather than guess.
  if (!groups) return true
  const embeddedV4 = `${groups[6] >> 8}.${groups[6] & 0xff}.${groups[7] >> 8}.${groups[7] & 0xff}`
  const firstFiveZero = groups.slice(0, 5).every((g) => g === 0)
  if (firstFiveZero && groups[5] === 0 && groups[6] === 0 && (groups[7] === 0 || groups[7] === 1)) return true // :: and ::1
  // IPv4-mapped (::ffff:a.b.c.d, which URL parsing serialises as ::ffff:7f00:1), IPv4-compatible (::a.b.c.d)
  // and NAT64 (64:ff9b::a.b.c.d) addresses carry an IPv4 target: judge that target.
  if (firstFiveZero && (groups[5] === 0xffff || groups[5] === 0)) return isPrivateIPv4(embeddedV4)
  if (groups[0] === 0x64 && groups[1] === 0xff9b && groups.slice(2, 6).every((g) => g === 0)) return isPrivateIPv4(embeddedV4)
  if ((groups[0] & 0xffc0) === 0xfe80) return true // link-local, fe80::/10
  if ((groups[0] & 0xffc0) === 0xfec0) return true // site-local, fec0::/10 (deprecated)
  if ((groups[0] & 0xfe00) === 0xfc00) return true // unique local, fc00::/7
  if ((groups[0] & 0xff00) === 0xff00) return true // multicast
  return false
}

function isPrivateAddress(ip: string): boolean {
  return ip.includes(':') ? isPrivateIPv6(ip) : isPrivateIPv4(ip)
}

const MAX_REDIRECTS = 20

export interface GuardedFetchOptions {
  /** The transport to use; the platform's fetch when absent. */
  fetchImpl?: typeof fetch
  /** Name resolution for the check, from the host. Without it only the written host is checked. */
  resolve?: AddressResolver
}

async function assertAllowed(url: URL, resolve: AddressResolver | undefined): Promise<void> {
  if (url.username || url.password) throw new PrivateAddressError(url.href, 'credentials in the URL are not allowed')
  const hostname = stripBrackets(url.hostname).replace(/\.$/, '')
  if (hostname === 'localhost' || hostname.endsWith('.localhost')) throw new PrivateAddressError(url.href, `"${hostname}" is a loopback name`)
  const literal = isLiteralIpAddress(hostname)
  const addresses = literal ? [hostname] : resolve ? await resolve(hostname) : []
  const blocked = addresses.find(isPrivateAddress)
  if (blocked !== undefined) throw new PrivateAddressError(url.href, `"${blocked}" is a private/loopback/link-local address`)
}

/** fetch with the address rules applied to the first URL and, where redirects are visible, to every redirect. */
export async function guardedFetch(input: string, init: RequestInit, options: GuardedFetchOptions = {}): Promise<Response> {
  const origin = (globalThis as { location?: { origin?: string; href?: string } }).location
  let url: URL
  try {
    url = new URL(input)
  } catch {
    // A relative address: only a page has something to resolve it against.
    if (!origin?.href) return (options.fetchImpl ?? fetch)(input, init)
    url = new URL(input, origin.href)
  }
  // The page's own origin is not a new destination.
  if (origin?.origin && origin.origin !== 'null' && url.origin === origin.origin) return (options.fetchImpl ?? fetch)(input, init)
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return (options.fetchImpl ?? fetch)(input, init)

  // A page cannot see where a redirect leads, so there the platform follows it and only the first address is checked.
  const inPage = origin?.origin !== undefined
  if (inPage && !options.fetchImpl) {
    await assertAllowed(url, options.resolve)
    return fetch(input, init)
  }
  const transport: typeof fetch = options.fetchImpl ?? ((...args) => fetch(...args))

  let current = url
  let method = (init.method ?? 'GET').toUpperCase()
  let body = init.body
  const headers = new Headers(init.headers)
  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
    await assertAllowed(current, options.resolve)
    const response = await transport(current.href, { ...init, method, body, headers: Object.fromEntries(headers), redirect: 'manual' })
    if (response.type === 'opaqueredirect') throw new PrivateAddressError(current.href, 'it redirects, and the target cannot be checked here')
    const location = response.headers.get('location')
    if (![301, 302, 303, 307, 308].includes(response.status) || !location) return response
    await response.body?.cancel().catch(() => {})
    const next = new URL(location, current)
    if (next.protocol !== 'http:' && next.protocol !== 'https:') throw new PrivateAddressError(next.href, 'redirect to another scheme')
    if ((response.status === 303 && method !== 'HEAD') || ((response.status === 301 || response.status === 302) && method === 'POST')) {
      method = 'GET'
      body = undefined
      headers.delete('content-type')
      headers.delete('content-length')
    }
    if (next.origin !== current.origin) for (const name of ['authorization', 'cookie', 'proxy-authorization']) headers.delete(name)
    current = next
  }
  throw new Error(`Too many redirects while fetching "${input}"`)
}
