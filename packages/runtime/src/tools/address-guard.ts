// Address rules for the built-in fetch tool: no loopback, private or link-local targets. The address classification is the
// shared one (../web); unlike the web tools' check, this one also allows literal public addresses and any port, which the
// built-in tool has always accepted.
//
// This package also runs in browsers, so it holds no Node code: what is checked depends on what the host passes.
// With nothing passed, only the written host is checked. A host that can resolve names passes `resolve` (and, to
// connect to exactly the checked address, a `fetchImpl` that does so); redirects are then checked one by one.
import { isLiteralIpAddress, isLoopbackName, isPrivateAddress, stripBrackets } from '../web'

export class PrivateAddressError extends Error {
  constructor(public readonly requestedUrl: string, public readonly detail: string) {
    super(`Refusing to fetch "${requestedUrl}": ${detail}. A host that needs local addresses can register createFetchTool({ allowLocalAddresses: true }).`)
    this.name = 'PrivateAddressError'
  }
}

/** Resolves a host name to its addresses. */
export type AddressResolver = (hostname: string) => Promise<string[]>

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
  if (isLoopbackName(hostname)) throw new PrivateAddressError(url.href, `"${hostname}" is a loopback name`)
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
