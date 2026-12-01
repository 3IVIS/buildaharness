/** Address rules shared by every web fetch: which targets are loopback, private, link-local or otherwise not public. */

/** Thrown for a refused target, instead of a falsy value, so a caller cannot proceed past it by accident. */
export class PrivateNetworkTargetError extends Error {
  constructor(public readonly requestedUrl: string, public readonly detail: string) {
    super(`Refusing to fetch "${requestedUrl}": ${detail}`)
    this.name = 'PrivateNetworkTargetError'
  }
}

/** Resolves a host name to its IP addresses. The host supplies it: this code has no DNS of its own. */
export type DnsResolver = (hostname: string) => Promise<string[]>

export function stripBrackets(hostname: string): string {
  return hostname.replace(/^\[/, '').replace(/\]$/, '')
}

export function isLiteralIpAddress(hostname: string): boolean {
  return /^\d+\.\d+\.\d+\.\d+$/.test(hostname) || hostname.includes(':')
}

function isPrivateIPv4(ip: string): boolean {
  const parts = ip.split('.').map(Number)
  // Not an address at all: refuse rather than guess.
  if (parts.length !== 4 || parts.some((p) => Number.isNaN(p) || p < 0 || p > 255)) return true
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

export function isPrivateAddress(ip: string): boolean {
  return ip.includes(':') ? isPrivateIPv6(ip) : isPrivateIPv4(ip)
}

/** True for `localhost` and any name under it, with or without a trailing dot. */
export function isLoopbackName(hostname: string): boolean {
  const name = hostname.toLowerCase().replace(/\.+$/, '')
  return name === 'localhost' || name.endsWith('.localhost')
}

/**
 * Refuses non-http(s) schemes, credentials, ports other than 80/443, loopback names and raw IP literals (all before any
 * DNS call), then resolves the name and refuses it if any address is not public or there is none. A caller that follows
 * redirects must call this again for every hop.
 */
export async function assertPublicHttpUrl(url: string, resolve: DnsResolver): Promise<void> {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw new PrivateNetworkTargetError(url, 'not a valid URL')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new PrivateNetworkTargetError(url, `unsupported scheme "${parsed.protocol}"`)
  }
  if (parsed.username || parsed.password) {
    throw new PrivateNetworkTargetError(url, 'credentials in the URL are not allowed')
  }
  if (parsed.port && parsed.port !== '80' && parsed.port !== '443') {
    throw new PrivateNetworkTargetError(url, `port "${parsed.port}" is not allowed (only 80/443)`)
  }

  const hostname = stripBrackets(parsed.hostname)

  if (isLoopbackName(hostname)) {
    throw new PrivateNetworkTargetError(url, `"${hostname}" resolves to a loopback address`)
  }

  if (isLiteralIpAddress(hostname)) {
    throw new PrivateNetworkTargetError(url, 'raw IP address targets are not allowed; a hostname is required')
  }

  const addresses = await resolve(hostname)
  if (addresses.length === 0) {
    throw new PrivateNetworkTargetError(url, `could not resolve "${hostname}"`)
  }
  for (const address of addresses) {
    if (isPrivateAddress(address)) {
      throw new PrivateNetworkTargetError(url, `"${hostname}" resolves to private/loopback/link-local address "${address}"`)
    }
  }
}
