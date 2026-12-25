// Turning web search on in one step, for every surface: which route fits the host, and a check of the key that runs a real search.
// Pure (no node:* and no DOM imports): the host passes its own search function.
import type { AssistantConfig } from './config.js'
import type { WebSearchResult } from './web-tools.js'

/**
 * The settings to save together with "web search on". A browser tab cannot call the search service or read pages itself (CORS), so there
 * the proxy is used; a desktop app or terminal reads them directly.
 */
export function webSearchPatch(browserTab: boolean): Pick<AssistantConfig, 'enableWeb' | 'webBackend'> {
  return { enableWeb: true, webBackend: browserTab ? 'proxy' : 'direct' }
}

export interface WebSearchCheck {
  ok: boolean
  message: string
}

/** Runs one search and says in plain words whether web search works with these settings. Never throws. */
export async function checkWebSearch(search: (query: string) => Promise<WebSearchResult[]>, via: { proxyUrl?: string } = {}): Promise<WebSearchCheck> {
  try {
    const found = await search('Aielia web search test')
    return { ok: true, message: `Web search works (${found.length} result${found.length === 1 ? '' : 's'} for a test search).` }
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error)
    // A fetch that never got an answer throws a TypeError: the address is wrong, the server is down or it does not allow this page.
    if (error instanceof TypeError) return { ok: false, message: via.proxyUrl ? `Nothing answered at ${via.proxyUrl}. Check the search proxy's address.` : 'The search service could not be reached from here.' }
    return { ok: false, message: `The test search failed: ${why}` }
  }
}
