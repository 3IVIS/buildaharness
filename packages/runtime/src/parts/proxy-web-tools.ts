// Web search and page fetching through a proxy, for a place that cannot do either itself (a browser tab: no CORS-free fetch, no DNS). Search
// goes to the proxy's /web/search and each result carries a signed `fetchTag`, kept by address. A later fetch of that exact address presents
// the tag back; an address the model did not get from a search has no tag, so it goes through /web/grant, and only when the person typed it
// (the app's `isUserAuthoredUrl`): granting every address the model asks for would let it fetch one it invented or lifted from page text.
import type { DnsResolver } from '../web-address'
import type { WebSearchResult } from '../web'

export interface ProxyWebConfig {
  proxyUrl: string
  authToken?: string
  /** Sent fresh with every search, never persisted by the proxy. */
  braveApiKey?: string
}

export interface ProxyWebTools {
  search: (query: string) => Promise<WebSearchResult[]>
  fetchImpl: typeof fetch
  dns: DnsResolver
}

/**
 * A public address that is never routable (203.0.113.1, TEST-NET-3), given to the address guard in place of a DNS answer. The guard treats an
 * empty answer as unresolvable, a plain tab has no DNS to give, and the real check happens in the proxy's own /web/fetch. Addresses that are
 * not http(s), carry credentials, are literal IPs or name localhost are still refused before the resolver is asked.
 */
export const PROXY_MODE_DNS_SENTINEL: DnsResolver = async () => ['203.0.113.1']

interface ProxyErrorBody {
  error?: string
}

export function createProxyWebTools(config: ProxyWebConfig, isUserAuthoredUrl: (url: string) => boolean): ProxyWebTools {
  const fetchTagsByUrl = new Map<string, string>()

  async function callProxy<T>(path: string, body: unknown): Promise<T> {
    const response = await fetch(`${config.proxyUrl}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.authToken}` },
      body: JSON.stringify(body),
    })
    const json = (await response.json().catch(() => undefined)) as (T & ProxyErrorBody) | undefined
    if (!response.ok) throw new Error(json?.error ?? `proxy request to ${path} failed with HTTP ${response.status}`)
    return json as T
  }

  const search = async (query: string): Promise<WebSearchResult[]> => {
    const { results } = await callProxy<{ results: (WebSearchResult & { fetchTag: string })[] }>('/web/search', { query, braveApiKey: config.braveApiKey })
    for (const r of results) fetchTagsByUrl.set(r.url, r.fetchTag)
    return results.map(({ title, url, snippet }) => ({ title, url, snippet }))
  }

  // Only the target address is read: a fetch of a page is always a plain GET. The proxy follows redirects itself, so the answer is never a 3xx.
  const fetchImpl: typeof fetch = async (input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    let fetchTag = fetchTagsByUrl.get(url)
    if (!fetchTag) {
      if (!isUserAuthoredUrl(url)) throw new Error('fetch_url refused: that URL was neither returned by web_search nor typed by the user')
      fetchTag = (await callProxy<{ fetchTag: string }>('/web/grant', { url })).fetchTag
    }
    const { text } = await callProxy<{ text: string; finalUrl: string; truncated: boolean }>('/web/fetch', { url, fetchTag })
    return new Response(text, { status: 200, headers: { 'content-type': 'text/plain; charset=utf-8' } })
  }

  return { search, fetchImpl, dns: PROXY_MODE_DNS_SENTINEL }
}
