/**
 * Aielia's web tools: the shared safe web access (`@buildaharness/runtime/web`) with this host's defaults. With nothing
 * injected, names are resolved by node:dns and, in Node, the connection is pinned to the checked address.
 */
import type { ToolDefinition } from '@buildaharness/runtime'
import {
  assertPublicHttpUrl as assertPublicHttpUrlWith,
  createPinnedFetch,
  createWebTools,
  FETCH_URL_TOOL,
  WEB_SEARCH_TOOL,
  type DnsResolver,
  type WebSearchResult,
} from '@buildaharness/runtime/web'

export { PrivateNetworkTargetError, FETCH_URL_TOOL, WEB_SEARCH_TOOL } from '@buildaharness/runtime/web'
export type { DnsResolver, WebSearchResult } from '@buildaharness/runtime/web'

export interface WebToolsContext {
  /** No default implementation — the caller supplies a real search backend (an API client, etc.), same way FileToolsContext's `backend` is injected rather than defaulted to real disk. `braveSearch` is a ready-made one. */
  search(query: string): Promise<WebSearchResult[]>
  /** Overrides the HTTP client fetch_url uses. Lets tests and non-browser runtimes inject their own. */
  fetchImpl?: typeof fetch
  /** Injected DNS resolver for the address check — defaults to a lazily-imported node:dns/promises. */
  dns?: DnsResolver
}

/**
 * node:dns/promises, loaded lazily (not a static top-level import) so this module has no
 * hard Node dependency — it's reachable from assistant.ts/index.ts, which is also bundled
 * into the browser build (chat-ui), and a static `import 'node:dns/promises'` would break
 * that build even though this path only actually runs when a caller omits `dns`.
 */
async function defaultDnsResolver(hostname: string): Promise<string[]> {
  const dns = await import('node:dns/promises')
  const records = await dns.lookup(hostname, { all: true })
  return records.map((r) => r.address)
}

const isNode = (): boolean => typeof process !== 'undefined' && typeof process.versions?.node === 'string'

/** A Node built-in, loaded so that browser bundles neither include nor request it (see defaultDnsResolver). */
async function nodeModule<T>(name: string): Promise<T> {
  const builtin = (process as unknown as { getBuiltinModule?: (id: string) => unknown }).getBuiltinModule
  return (builtin ? builtin(name) : await import(/* @vite-ignore */ name)) as T
}

/**
 * What to connect with when the caller supplies nothing: the pinned transport in Node, the platform's fetch elsewhere.
 * A browser or webview has no connect hook, and a caller that supplies fetchImpl owns the connection: there the name is
 * checked first and resolved again on connect.
 */
function defaultTransport(resolve: DnsResolver): typeof fetch {
  if (!isNode()) return (...args) => fetch(...args)
  return createPinnedFetch(
    async () => ({
      http: await nodeModule<typeof import('node:http')>('node:http'),
      https: await nodeModule<typeof import('node:https')>('node:https'),
      zlib: await nodeModule<typeof import('node:zlib')>('node:zlib'),
      stream: await nodeModule<typeof import('node:stream')>('node:stream'),
    }),
    { resolve },
  )
}

/** The shared address check, with node:dns as the resolver when none is given. */
export function assertPublicHttpUrl(url: string, dns: DnsResolver = defaultDnsResolver): Promise<void> {
  return assertPublicHttpUrlWith(url, dns)
}

export const WEB_TOOLS: ToolDefinition[] = [WEB_SEARCH_TOOL, FETCH_URL_TOOL]

export type WebToolResult = { kind: 'text'; text: string }

/** Executes web_search/fetch_url. Both return raw, untagged text — trust-tagging is applied by the caller (assistant.ts), not here, so this stays a plain I/O layer like executeFileTool. */
export async function executeWebTool(ctx: WebToolsContext, toolName: string, input: Record<string, unknown>): Promise<WebToolResult> {
  const resolve = ctx.dns ?? defaultDnsResolver
  const tools = createWebTools({ search: (query) => ctx.search(query), resolve, fetch: ctx.fetchImpl ?? defaultTransport(resolve) })
  return { kind: 'text', text: await tools.execute(toolName, input) }
}
