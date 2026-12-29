// When a web search or a page fetch may leave without asking. A query or an address is chosen by the model, so once a conversation holds
// anything besides what the person typed (files, saved notes, command or tool output, earlier pages) it could carry that out. From then
// on only addresses the person typed, or a search returned, are fetched without a yes; every search asks. No node:* and no DOM imports.
import { addressesIn, type MemoryAdapter } from '@buildaharness/runtime'
import { parseAttachedMessage } from './attachments.js'
import { showHiddenCharacters } from './diff-format.js'

export const WEB_TOOL_NAMES: readonly string[] = ['web_search', 'fetch_url']
const MAX_KEPT_URLS = 500

/** Said to a model whose call cannot be asked about where it runs. */
export const WEB_NEEDS_APPROVAL_REASON =
  'This conversation holds content from outside what the person typed, so this web request needs their yes. Call it again on its own so ' +
  'they can be asked; if it is refused again, tell them what you wanted to search or fetch and that it was not sent.'

interface Kept {
  outside: boolean
  /** Addresses the person typed or a search returned. */
  urls: string[]
}

const key = (sessionId: string): string => `web-gate:${sessionId}`
const normalized = (url: string): string | undefined => {
  try {
    return new URL(url).toString()
  } catch {
    return undefined
  }
}

export class WebGate {
  private readonly sessions = new Map<string, Kept>()

  constructor(private readonly memory: () => MemoryAdapter) {}

  private kept(sessionId: string): Kept {
    let kept = this.sessions.get(sessionId)
    if (!kept) this.sessions.set(sessionId, (kept = { outside: false, urls: [] }))
    return kept
  }

  private save(sessionId: string): Promise<unknown> {
    return this.memory().set(key(sessionId), this.kept(sessionId))
  }

  /**
   * Called as a turn starts. `typed` is the message as the person sent it (undefined for text the app wrote itself); `hasHistory` says the
   * conversation already had messages, which without a record (an earlier version) counts as outside content.
   */
  async begin(sessionId: string, typed: string | undefined, hasHistory: boolean, webOn: boolean): Promise<void> {
    const stored = (await this.memory().get(key(sessionId))) as Kept | null | undefined
    this.sessions.set(sessionId, stored ?? { outside: hasHistory, urls: [] })
    if (typed !== undefined) {
      const { text, files, pictures = [] } = parseAttachedMessage(typed)
      if (files.length > 0 || pictures.length > 0) this.kept(sessionId).outside = true
      this.addUrls(sessionId, addressesIn(text))
    }
    // Without web access there is nothing to keep unless outside content was seen: a missing record with history reads as outside.
    if (webOn || stored || this.kept(sessionId).outside) await this.save(sessionId)
  }

  private addUrls(sessionId: string, urls: readonly string[]): void {
    const kept = this.kept(sessionId)
    const all = [...new Set([...kept.urls, ...urls.flatMap((u) => normalized(u) ?? [])])]
    kept.urls = all.slice(-MAX_KEPT_URLS)
  }

  async noteOutside(sessionId: string): Promise<void> {
    if (this.kept(sessionId).outside) return
    this.kept(sessionId).outside = true
    await this.save(sessionId)
  }

  async noteSearchResults(sessionId: string, urls: readonly string[]): Promise<void> {
    this.addUrls(sessionId, urls)
    await this.save(sessionId)
  }

  holdsOutsideContent(sessionId: string): boolean {
    return this.kept(sessionId).outside
  }

  needsApproval(sessionId: string, tool: string, input: Record<string, unknown>): boolean {
    if (!WEB_TOOL_NAMES.includes(tool) || !this.holdsOutsideContent(sessionId)) return false
    if (tool === 'web_search') return true
    const url = typeof input.url === 'string' ? normalized(input.url) : undefined
    return url === undefined || !this.kept(sessionId).urls.includes(url)
  }

  async forget(sessionId: string): Promise<void> {
    this.sessions.delete(sessionId)
    await this.memory().delete(key(sessionId))
  }
}

/** What the person is asked to approve: exactly what would be sent. */
export function webApprovalReason(tool: string, input: Record<string, unknown>): string {
  const sent = showHiddenCharacters(String(tool === 'web_search' ? input.query : input.url))
  const what = tool === 'web_search' ? `Proposes searching the web for:\n  ${JSON.stringify(sent)}` : `Proposes fetching:\n  ${sent}`
  const why = tool === 'web_search' ? 'the search words leave this device' : 'you did not type this address and no search returned it'
  return `${what}\nAsked because this conversation holds content from outside what you typed (files, saved notes, pages or tool results), and ${why}.`
}
