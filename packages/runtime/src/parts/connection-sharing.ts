// Two screens of one app (a chat and a writer) served from the same origin keep their model connections apart. This part copies a connection from one
// to the other once, so a person who set up one is not asked again. A page that already has its own connection is never touched; a copy is made once
// (after that each is changed and cleared on its own). Pure apart from the key-value port, which never throws into the caller.
//
// The shapes of the two stored values are the app's: the chat side is an object of config keys (`llmBackend`, `apiKey`, `proxyUrl`, ...), the other side
// is an `OwnConnection` under its own key. The stored bytes are what the app wrote before this part existed.
import type { OwnConnection } from './own-connection'

/** The smallest store that fits: the browser's `localStorage` does. Reads and writes may throw; the part catches them. */
export interface KeyValuePort {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export interface ConnectionSharingOptions {
  store: KeyValuePort
  /** The key of the chat side: an object of config keys. */
  chatKey: string
  /** The key of the other side: an `OwnConnection`. */
  otherKey: string
  /** Set once a copy was made, or the other side was cleared on purpose, so a cleared page does not fill itself again. */
  seededKey: string
  /** The `llmBackend` values a direct provider connection may have. A chat page with another backend (or none, with a key) is not copied. */
  providers: readonly string[]
}

export interface ConnectionSharing {
  /** The connection and search key in the chat page's saved settings, in the other side's shape; undefined when the chat page has none. */
  connectionFromChat(chat: Record<string, unknown> | undefined): OwnConnection | undefined
  /** The other side's first start: a copy of the chat page's connection, if there is one and it has never been set up or cleared. */
  connectionFromChatOnce(): OwnConnection | undefined
  /** The chat page's first start: a copy of the other side's connection, if the chat page has no connection of its own. */
  seedChatFromOther(): void
  /** Remembers that a copy was made (or the other side was cleared on purpose). */
  markShared(): void
}

const text = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
const withoutSlash = (v: unknown): string | undefined => text(v)?.replace(/\/+$/, '')

export function createConnectionSharing(o: ConnectionSharingOptions): ConnectionSharing {
  const readJson = (key: string): Record<string, unknown> | undefined => {
    try {
      const raw = o.store.getItem(key)
      const parsed: unknown = raw ? JSON.parse(raw) : undefined
      return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : undefined
    } catch {
      return undefined
    }
  }
  const seeded = (): boolean => {
    try {
      return o.store.getItem(o.seededKey) !== null
    } catch {
      return true
    }
  }
  const markShared = (): void => {
    try {
      o.store.setItem(o.seededKey, '1')
    } catch {
      /* nothing to remember it in */
    }
  }
  const connectionFromChat = (chat: Record<string, unknown> | undefined): OwnConnection | undefined => {
    if (!chat) return undefined
    const backend = chat.llmBackend as string | undefined
    const searchKey = text(chat.braveApiKey)
    const githubToken = text(chat.githubToken)
    if (backend === 'proxy') {
      const modelUrl = withoutSlash(chat.proxyUrl)
      return modelUrl ? { provider: 'proxy', apiKey: text(chat.authToken) ?? '', modelUrl, searchKey, githubToken } : undefined
    }
    const apiKey = text(chat.apiKey)
    if (!apiKey || (backend !== undefined && !o.providers.includes(backend))) return undefined
    // Behind a direct provider, the chat page's proxy address and token are for reading pages (they are the model proxy's only when the provider is 'proxy').
    const pagesUrl = chat.webBackend === 'proxy' ? withoutSlash(chat.proxyUrl) : undefined
    return { provider: (backend as OwnConnection['provider'] | undefined) ?? 'anthropic', apiKey, searchKey, githubToken, ...(pagesUrl ? { pagesUrl, pagesToken: text(chat.authToken) } : {}) }
  }
  return {
    connectionFromChat,
    connectionFromChatOnce() {
      if (seeded()) return undefined
      const found = connectionFromChat(readJson(o.chatKey))
      if (found) markShared()
      return found
    },
    seedChatFromOther() {
      if (seeded()) return
      const chat = readJson(o.chatKey)
      if (connectionFromChat(chat) || chat?.llmBackend !== undefined || chat?.apiKey !== undefined || chat?.authToken !== undefined) return
      const w = readJson(o.otherKey)
      const provider = w?.provider as string | undefined
      if (!w || !provider) return
      const patch: Record<string, unknown> = { ...chat, llmBackend: provider }
      if (provider === 'proxy') {
        if (!text(w.modelUrl)) return
        patch.proxyUrl = text(w.modelUrl)
        patch.authToken = text(w.apiKey) ?? ''
      } else {
        if (!text(w.apiKey)) return
        patch.apiKey = text(w.apiKey)
        // The page-reading proxy fits the chat page's single proxy address only when the model is not itself behind a proxy.
        if (text(w.pagesUrl)) {
          patch.webBackend = 'proxy'
          patch.proxyUrl = text(w.pagesUrl)
          patch.authToken = text(w.pagesToken) ?? ''
        }
      }
      // The chat page has no use for a GitHub token yet; it keeps it so the two pages stay in step.
      if (text(w.githubToken)) patch.githubToken = text(w.githubToken)
      if (text(w.searchKey) && !text(patch.braveApiKey)) patch.braveApiKey = text(w.searchKey)
      try {
        o.store.setItem(o.chatKey, JSON.stringify(patch))
        markShared()
      } catch {
        /* storage unavailable: nothing is shared */
      }
    },
    markShared,
  }
}
