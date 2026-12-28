import {
  ACTIVITY_KEY,
  type ActivityLog,
  type FolderReader,
  ArticleService,
  serializeByArticle,
  PersonalAssistant,
  WEB_FEATURES,
  buildAssistantOptions,
  modelFailureHint, saysWhereToFix,
  recordWriterMessage,
  readWriterIntent,
  type WriterIntent,
  createArticleChatPort,
  createLlmClient,
  createMemoryAdapterArticleStore,
  defaultWriteModels,
  loadPermissions,
  savePermissions,
  suggestedModels,
  type ArticleStore,
  type SpendSnapshot,
  type AssistantConfig,
  type WritePermissions,
  type WriterChatPort,
} from '@buildaharness/aielia'
import { createActivityLog, createWriteConnection, IndexedDBAdapter, raceStop, readReferencePages, refuseAfterStop, refuseRemovedSaves, writeChatTurn, writeRecordTurn, type AbortGate, type ILLMClient } from '@buildaharness/runtime'
import { getAssistantTestHooks } from '../assistant-test-hooks'
import { createProxyWebTools, pageReader } from '../web-context'
import { browserFolderPicker } from './folder-access'

/** The models the page uses. `chat` is for the chat, edit suggestions and checks started from the chat; `auto` is for checks that run by themselves. */
export interface WriteModels {
  chat(): string
  auto(): string
  setChat(model: string): Promise<void>
  setAuto(model: string): Promise<void>
  /** Suggestions for the pickers; any id can be typed. */
  suggestions: string[]
}

/** What the Write page needs from the outside: the article service, the chat, and the articles' chat port. */
export interface WriteServices {
  /** The model backend in use ("anthropic", "claude-cli" and so on), which decides what a failed call tells the writer to try. */
  backend: string
  service: ArticleService
  store: ArticleStore
  port: WriterChatPort
  /** On the keyless sample page: the visitor's own articles are kept in this browser (false or absent: they are lost with the page). */
  keepsOwn?: boolean
  /** One chat turn about the article currently open. `model` is the model that answered. */
  chat(message: string, activeArticleId: string | undefined, live?: { onToken?: (token: string) => void; signal?: AbortSignal }): Promise<{ reply: string; model: string; stopped?: boolean; failed?: boolean }>
  /** The last model call that failed since this was cleared, if one did. */
  /** Set to the running job's signal, so a Stop refuses the article steps' further model calls. */
  stopGate?: AbortGate
  modelError?(): string | undefined
  clearModelError?(): void
  /**
   * Only the recording half of a chat turn, for a message that asks for an edit, a draft or suggestions: what the writer says (comments, decisions,
   * corrections) is kept in the article's record as in any turn, but no reply is written. One model call instead of the whole turn.
   * `recorded` is false when the record could not be made (the edit goes ahead; the page says so).
   */
  record(message: string, activeArticleId: string | undefined, live?: { signal?: AbortSignal }): Promise<{ model: string; recorded: boolean; stopped?: boolean }>
  /** What a message asks for, read by the model (the automatic-checks model, which is the cheaper one): change the text, suggest changes, or just answer. A failure reads as an answer. */
  /** Removes the last exchange from what the assistant remembers of the conversation. */
  undoLastTurn(): Promise<void>
  /** Takes the exchanges about a deleted article out of what the assistant remembers of the conversation (`'all'`: the whole of it). */
  forgetExchanges(asked: readonly { text: string; gone: boolean }[] | 'all'): Promise<void>
  intent(message: string, context: { articleHasText: boolean; lastReply?: string }, live?: { signal?: AbortSignal }): Promise<WriterIntent>
  /** Reads the pages a message pointed to, for a change that should follow them. `block` is their text for the model's instruction; each page that could not be read is in `failed` with why. */
  readReferences(urls: string[]): Promise<{ block: string; failed: { url: string; reason: string }[] }>
  models: WriteModels
  permissions: { get(): Promise<WritePermissions>; set(p: WritePermissions): Promise<void> }
  /** Dollars spent on model calls in this browser so far (counts toward the cap). */
  spentUsd(): number
  /** What has been spent and used so far, and a way to hear about every new model call. */
  spend: { snapshot(): SpendSnapshot; subscribe(listener: () => void): () => void }
  /** Whether this page can search the web for sources (a proxy and a search key are set up). */
  canSearch: boolean
  /** Whether this page can read a web page by its address (a proxy is set up). */
  canReadPages: boolean
  /** Asks the writer for a folder on their computer to take source files from. Absent where the browser cannot (Safari, Firefox). Resolves to undefined when cancelled. */
  pickFolder?: () => Promise<FolderReader | undefined>
  /** The writer's GitHub token, for reading a private repository. Read when a repository is added, so a change in Settings applies at once. */
  readonly githubToken?: string
  /** What the host is called in Settings text: 'browser' (default) or 'app'. */
  hostName?: 'browser' | 'app'
  /** The host's own way to make a network call to GitHub, for a host whose page cannot call it directly (the desktop webview). Absent: the page's own fetch. */
  readonly githubFetch?: typeof fetch
  /** Saves the GitHub token. Present only where Write keeps the token itself (a host with no connection screen of its own for it). */
  setGithubToken?: (token: string | undefined) => Promise<void>
  /** Saves a file the writer asked for (an export). Absent where a download link does the job (a browser tab). */
  saveFile?: (name: string, data: string | Uint8Array) => Promise<void | boolean>
  /** How Write has been used here: one small record per background job, kept only in this browser or app. */
  activity: ActivityLog
  /** Dollars and calls so far for each kind of call, biggest first. */
  spendByType(): { id: string; usd: number; calls: number }[]
  /** Deletes every article, version, comment, source and saved setting, the chat and the spending record, and puts the models back to their defaults. The connection (the key) is kept. */
  deleteAllData(): Promise<void>
}

const SESSION_ID = 'write'
/** After Stop, a model call of an article step is given this long to finish (its result is kept) before it is given up. */
export const STOP_CUT_MS = 8000
const CHAT_MODEL_KEY = 'writer:model-chat'
const AUTO_MODEL_KEY = 'writer:model-auto'
const GITHUB_TOKEN_KEY = 'writer:github-token'

export async function assembleWriteServices(parts: {
  store: ArticleStore
  llm: ILLMClient
  /** Where the model defaults come from: the backend, and the model from the visitor's settings if they set one. */
  backend?: string
  configuredModel?: string
  buildAssistant: (port: WriterChatPort, llm: ILLMClient, model: string) => Promise<PersonalAssistant>
  /** Reads a web page as text. Absent when this browser cannot reach pages. */
  fetchWeb?: (url: string) => Promise<string>
  /** Searches the web for pages that might back a claim. Absent when no search is set up. */
  searchWeb?: (query: string) => Promise<{ title: string; url: string; snippet: string }[]>
  pickFolder?: () => Promise<FolderReader | undefined>
  githubToken?: string
  /** Write keeps the GitHub token in its own settings (the host has no place for it), and Settings shows a field for it. */
  keepGithubToken?: boolean
  hostName?: 'browser' | 'app'
  githubFetch?: typeof fetch
  saveFile?: (name: string, data: string | Uint8Array) => Promise<void | boolean>
}): Promise<WriteServices> {
  // A second tab may delete an article this one still holds: nothing here writes it back.
  const store = refuseRemovedSaves(parts.store)
  const backend = parts.backend ?? 'anthropic'
  const defaults = defaultWriteModels(backend, parts.configuredModel)
  let assistant: PersonalAssistant | undefined
  // Every model call, the article steps and the chat alike, goes through the cap (the connection holds the models, the token, the spend and the cap).
  const conn = await createWriteConnection({
    store, llm: parts.llm, backend, defaults, suggestions: suggestedModels(backend),
    keys: { chat: CHAT_MODEL_KEY, auto: AUTO_MODEL_KEY, githubToken: GITHUB_TOKEN_KEY },
    githubToken: parts.githubToken, keepGithubToken: parts.keepGithubToken,
    loadPermissions: () => loadPermissions(store), savePermissions: (p) => savePermissions(store, p),
    // In the dev mirror, each counted call's usage as the client reported it (so a count that looks wrong can be traced to the backend).
    onUsage: (usage) => mirrorPost('usage', 'call', usage),
    onChatModel: (m) => assistant?.setModel?.(m),
  })
  const { llm, models } = conn
  // The signal of the job running now: once the writer presses Stop, the article steps start no further model call.
  const stopGate: AbortGate = {}
  const service = serializeByArticle(new ArticleService({ store, llm: refuseAfterStop(llm, stopGate, { cutAfterMs: STOP_CUT_MS }), fetchWeb: parts.fetchWeb, searchWeb: parts.searchWeb, modelFor: (role) => (role === 'writer' ? models.chat() : models.auto()) }))
  const port = createArticleChatPort(store, service)
  const built = await parts.buildAssistant(port, llm, models.chat())
  assistant = built

  return {
    backend,
    service,
    store,
    port,
    chat: (message, activeArticleId, live) => writeChatTurn({
      setActive: (id) => port.setActive(id), chatModel: models.chat, clearModelError: conn.clearModelError, modelError: conn.modelError, hint: modelFailureHint(backend), advised: saysWhereToFix,
      turn: (m, o) => built.turn(m, { sessionId: SESSION_ID, ...o }),
    }, message, activeArticleId, live),
    record: (message, activeArticleId, live) => writeRecordTurn({
      setActive: (id) => port.setActive(id), chatModel: models.chat, race: raceStop,
      // In the dev mirror, what the note-capturing call answered (its size and start), since it runs before every change and its output is paid for.
      record: (m) => {
        const seen = Object.create(llm) as typeof llm
        seen.callChatStructured = async (...args: Parameters<typeof llm.callChatStructured>) => { const r = await llm.callChatStructured(...args); mirrorPost('capture', 'raw', { chars: r.content.length, head: r.content.slice(0, 500) }); return r }
        return recordWriterMessage({ message: m, port }, refuseAfterStop(seen, { signal: live?.signal }), models.chat())
      },
    }, message, activeArticleId, live),
    stopGate,
    modelError: conn.modelError,
    clearModelError: conn.clearModelError,
    async undoLastTurn() { await built.undoLastTurn(SESSION_ID) },
    async forgetExchanges(asked) { await built.forgetExchanges(SESSION_ID, asked) },
    async intent(message, context, live) {
      const read = await readWriterIntent({ message, ...context }, llm, models.auto(), undefined, live?.signal)
      mirrorPost('intent', 'read', { message: message.slice(0, 200), ...read })
      return read
    },
    async readReferences(urls) {
      const { pages, failed } = await readReferencePages(urls, { fetchPage: parts.fetchWeb, maxChars: MAX_REFERENCE_CHARS, noReader: 'no web proxy is set up for reading pages (Settings, Connection)', noText: 'the page had no text' })
      mirrorPost('references', 'read', { urls, readChars: pages.map((p) => p.text.length), failed })
      return { block: pages.length ? ArticleService.referencePagesBlock(pages) : '', failed }
    },
    models,
    permissions: conn.permissions,
    canSearch: parts.searchWeb !== undefined,
    canReadPages: parts.fetchWeb !== undefined,
    pickFolder: parts.pickFolder,
    hostName: parts.hostName,
    githubFetch: parts.githubFetch,
    get githubToken() { return conn.githubToken() },
    setGithubToken: conn.setGithubToken,
    saveFile: parts.saveFile,
    async deleteAllData() {
      // The conversation Write held with the assistant goes too (a leftover transcript is scratch state, so a failure there is not fatal).
      try { await built.clearSession(SESSION_ID) } catch { /* nothing to remove */ }
      // Where Write keeps the GitHub token itself (the desktop app: in the OS keychain), it goes before the settings do.
      if (parts.keepGithubToken) await conn.setGithubToken?.(undefined)
      if (store.clearAll) await store.clearAll()
      else for (const a of await store.list()) await store.remove(a.id)
      conn.reset()
    },
    activity: createActivityLog(store, ACTIVITY_KEY),
    spentUsd: conn.spentUsd,
    spend: conn.spend,
    spendByType: conn.spendByType,
  }
}

/** The proxy that reads pages and searches: its address and access token (the token may be empty, as on the hosted one). */
export interface WebProxy { url: string; token: string }

/** Page reading and search through the proxy, sharing one set of search results so a found page can be read. Search needs the visitor's search key too. */
function proxyWeb(config: AssistantConfig, proxy: WebProxy): { fetchWeb: (url: string) => Promise<string>; searchWeb?: (query: string) => Promise<{ title: string; url: string; snippet: string }[]> } {
  const ctx = createProxyWebTools({ ...config, proxyUrl: proxy.url, authToken: proxy.token })
  return {
    fetchWeb: pageReader(ctx),
    searchWeb: config.braveApiKey ? ctx.search : undefined,
  }
}

/**
 * What the host (a browser tab, the desktop app) supplies to Write: where articles are kept, how model calls are made, and what it can reach.
 * Everything else about Write is the same on every host, so a host is only this.
 */
export interface WritePlatform {
  store: ArticleStore
  llm: ILLMClient
  /** Reads a web page as text. Absent where pages cannot be read. */
  fetchWeb?: (url: string) => Promise<string>
  /** Searches the web for pages that might back a claim. Absent when no search is set up. */
  searchWeb?: (query: string) => Promise<{ title: string; url: string; snippet: string }[]>
  /** Asks the writer for a folder to take source files or a repository from. Absent where the host has no folder access. */
  pickFolder?: () => Promise<FolderReader | undefined>
  /** The writer's GitHub token, for a private repository. */
  githubToken?: string
  /** Write keeps the GitHub token in its own settings and shows a field for it in Settings (the host has no connection screen for it). */
  keepGithubToken?: boolean
  /** What the host is called in Settings text. Default 'browser'. */
  hostName?: 'browser' | 'app'
  /** The host's own way to make a network call to GitHub. Absent: the page's own fetch. */
  githubFetch?: typeof fetch
  /** Saves a file the writer asked for. Absent where a download link does the job. */
  saveFile?: (name: string, data: string | Uint8Array) => Promise<void | boolean>
}

/** Write on any host: the connection (model and key) and what the host can do. */
export function createWriteServicesFor(config: AssistantConfig, platform: WritePlatform): Promise<WriteServices> {
  return assembleWriteServices({
    ...platform,
    backend: config.llmBackend,
    configuredModel: config.model,
    buildAssistant: (port, capped, model) => PersonalAssistant.create({ ...buildAssistantOptions({ ...config, model }, { llmClient: capped, features: WEB_FEATURES }), writerChat: port }),
  })
}

/** How much of a page the writer pointed to goes into the instruction. */
const MAX_REFERENCE_CHARS = 8000

/** Articles kept in the webview's or browser's IndexedDB. Both hosts start with this. */
export function indexedDbArticleStore(): ArticleStore {
  const store = createMemoryAdapterArticleStore(new IndexedDBAdapter({ namespace: 'aielia-write' }))
  return import.meta.env.DEV ? mirrorStore(store) : store
}

/** Dev server only: sends one event to the mirror (see vite.write.config.ts). */
let mirrorQueue: Promise<unknown> = Promise.resolve()
function mirrorPost(kind: string, id: string, bundle?: unknown): void {
  // One at a time and in order: two saves a few milliseconds apart must not reach the file swapped.
  if (import.meta.env.DEV) mirrorQueue = mirrorQueue.then(() => fetch('/__mirror', { method: 'POST', body: JSON.stringify({ kind, id, bundle }) })).catch(() => undefined)
}

/** Dev server only: copies every save and removal to vite.write.config.ts's /__mirror so a watcher can read the article. */
function mirrorStore(store: ArticleStore): ArticleStore {
  const post = mirrorPost
  const SECRET = /token|key|secret|password/i
  return {
    ...store,
    async save(id, bundle) {
      await store.save(id, bundle)
      post('save', id, bundle)
    },
    async remove(id) {
      await store.remove(id)
      post('remove', id)
    },
    async setSetting(key, value) {
      await store.setSetting(key, value)
      if (!SECRET.test(key)) post('setting', key, value)
    },
  }
}

/** A plain browser tab: IndexedDB storage, the visitor's own key, no file or shell tools. */
export function webWritePlatform(config: AssistantConfig, webProxy?: WebProxy, githubToken?: string): WritePlatform {
  // A plain browser tab cannot fetch arbitrary pages (CORS, and no DNS to check the address). Pages are read through the proxy
  // when the visitor set one up; otherwise the writer pastes the passage.
  const web = webProxy ? proxyWeb(config, webProxy) : undefined
  return {
    store: indexedDbArticleStore(),
    // A test build (VITE_E2E=1) can hand the page its own model client; a production bundle cannot reach this.
    llm: getAssistantTestHooks()?.makeLlmClient?.(config) ?? createLlmClient(config, { claudeCli: () => undefined }),
    fetchWeb: web?.fetchWeb,
    searchWeb: web?.searchWeb,
    pickFolder: browserFolderPicker(),
    githubToken,
  }
}

/** The real thing in a browser tab. */
export function createWriteServices(config: AssistantConfig, webProxy?: WebProxy, githubToken?: string): Promise<WriteServices> {
  return createWriteServicesFor(config, webWritePlatform(config, webProxy, githubToken))
}
