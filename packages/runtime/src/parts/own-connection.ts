// An app's own connection to a model and the web, kept apart from every other screen's settings: cleaned on the way in, stored under its
// own key, turned into the config keys the assistant reads. Pure apart from the storage port, which never throws into the caller.

export type ConnectionProvider = 'anthropic' | 'openai' | 'openrouter' | 'deepseek' | 'proxy'

export interface OwnConnection {
  provider: ConnectionProvider
  /** The provider key; for a self-hosted model proxy, the access token that proxy asks for (may be empty). */
  apiKey: string
  /** Only for provider 'proxy': the address of a proxy that answers model calls. */
  modelUrl?: string
  /** The address of a proxy that reads web pages and searches (optional; without it links stay links). */
  pagesUrl?: string
  /** The access token that proxy asks for, if it asks. */
  pagesToken?: string
  /** A search key, sent with each search and kept only on this device (optional). */
  searchKey?: string
  /** A token for a private repository. Sent only to its host. */
  githubToken?: string
}

const PROVIDERS: readonly string[] = ['anthropic', 'openai', 'openrouter', 'deepseek', 'proxy']

/** The connection as it should be kept, or undefined when it is not usable: a known provider and a key (a proxy needs its address instead). */
export function cleanConnection(raw: unknown): OwnConnection | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const r = raw as Record<string, unknown>
  const text = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
  const provider = PROVIDERS.includes(r.provider as string) ? (r.provider as ConnectionProvider) : undefined
  const apiKey = text(r.apiKey)
  const modelUrl = text(r.modelUrl)?.replace(/\/+$/, '')
  // A self-hosted proxy is identified by its address and may need no token; every other provider needs a key.
  if (!provider || (provider === 'proxy' ? !modelUrl : !apiKey)) return undefined
  return { provider, apiKey: apiKey ?? '', ...(provider === 'proxy' ? { modelUrl } : {}), pagesUrl: text(r.pagesUrl)?.replace(/\/+$/, ''), pagesToken: text(r.pagesToken), searchKey: text(r.searchKey), githubToken: text(r.githubToken) }
}

/** The storage the connection is kept in: the browser's `localStorage` fits. */
export interface ConnectionStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

/** The saved connection; a missing, unreadable or incomplete one is undefined. Storage failures never throw. */
export function loadConnection(storage: ConnectionStorage, key: string): OwnConnection | undefined {
  try {
    const raw = storage.getItem(key)
    return raw ? cleanConnection(JSON.parse(raw)) : undefined
  } catch {
    return undefined
  }
}

/** Keeps a connection (cleaned); an unusable one is not saved. A storage that fails is reported to `onFail`, never thrown. */
export function saveConnection(storage: ConnectionStorage, key: string, connection: OwnConnection, onFail?: (err: unknown) => void): void {
  const cleaned = cleanConnection(connection)
  if (!cleaned) return
  try {
    storage.setItem(key, JSON.stringify(cleaned))
  } catch (err) {
    onFail?.(err)
  }
}

export function clearConnection(storage: ConnectionStorage, key: string): void {
  try {
    storage.removeItem(key)
  } catch {
    // nothing stored that could be removed
  }
}

/** The config keys a connection sets (`llmBackend`, `apiKey` or `proxyUrl` with `authToken`, a web proxy, `braveApiKey`); empty without a connection. The app merges them over its build defaults. */
export function connectionConfigKeys(connection: OwnConnection | undefined): Record<string, unknown> {
  if (!connection) return {}
  return {
    llmBackend: connection.provider,
    ...(connection.provider === 'proxy' ? { proxyUrl: connection.modelUrl, authToken: connection.apiKey } : { apiKey: connection.apiKey }),
    // No address of their own: the build's default stands, else pages are not read.
    ...(connection.pagesUrl && connection.provider !== 'proxy' ? { webBackend: 'proxy', proxyUrl: connection.pagesUrl, authToken: connection.pagesToken ?? '' } : {}),
    braveApiKey: connection.searchKey,
  }
}

/** The proxy that reads web pages and searches: the one the person set, else the build's default; none means links stay links. Separate from the model proxy, which may be a different machine. */
export function webProxyOf(connection: OwnConnection | undefined, buildDefaults: { webBackend?: string; proxyUrl?: string; authToken?: string }): { url: string; token: string } | undefined {
  if (connection?.pagesUrl) return { url: connection.pagesUrl, token: connection.pagesToken ?? '' }
  if (buildDefaults.webBackend === 'proxy' && buildDefaults.proxyUrl) return { url: buildDefaults.proxyUrl, token: buildDefaults.authToken ?? '' }
  return undefined
}
