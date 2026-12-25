// What a writing page holds about its connection to a model: the model chosen for the chat and the one for automatic checks (saved, with defaults
// and a way back to them), the GitHub token when the page keeps it, the spend meter and cap that every model call goes through, the model's last
// error (for a reply that says why nothing came back) and the wiping of all of it. The article service, the chat and the assistant are the app's;
// this is the state under them. Shared part (parts.write_connection).
import type { ILLMClient } from '../llm-client'
import { createSpendMeter, withSpendCap, type SpendMeter, type SpendSnapshot, type SpendStore, type SpendStoreKeys } from '../spend'
import { createCappedClient, type CappedClientOptions } from './capped-client'
import { rememberErrors, savedText } from './call-support'
import { RATE_LIMITED_MARK } from '../model-error'
import { SPEND_CAP_ADVICE } from '../spend'

export interface WriteConnectionOptions<P extends { spendCapUsd?: number }> {
  /** Where the settings are kept (the article store has these two methods). */
  store: SpendStore
  /** The model client as the host made it; every call goes through the cap. */
  llm: ILLMClient
  backend: string
  /** The models used until the writer picks others. */
  defaults: { chat: string; auto: string }
  /** The models offered in the pickers; any id can be typed. */
  suggestions: string[]
  /** The setting keys. `githubToken` is needed only with `keepGithubToken`; `spend` names the two keys of the spend totals, so two apps over one store can each keep their own (the meter's defaults without it). */
  keys: { chat: string; auto: string; githubToken?: string; spend?: SpendStoreKeys }
  /** Given: a call named with `withCallType` (or by `classify`) is counted under its type, and the types in `cachedTypes` ask for prompt caching. Without it calls count in the total only. */
  callTypes?: Pick<CappedClientOptions, 'classify' | 'cachedTypes'>
  /** The token the host gives; the one the writer saved in Write's own settings wins when `keepGithubToken`. */
  githubToken?: string
  keepGithubToken?: boolean
  loadPermissions(): Promise<P>
  savePermissions(p: P): Promise<void>
  /** Told each counted call's usage as the client reported it (a dev mirror). */
  onUsage?(info: { backend: string; callType: string | undefined; model: string | undefined } & Record<string, unknown>): void
  /** Told the chat model whenever it changes, including back to the default after a wipe. */
  onChatModel?(model: string): void
}

export interface WriteConnection<P extends { spendCapUsd?: number }> {
  /** The client every call goes through: capped, and remembering the last error. */
  llm: ILLMClient
  meter: SpendMeter
  models: { chat(): string; auto(): string; setChat(model: string): Promise<void>; setAuto(model: string): Promise<void>; suggestions: string[] }
  permissions: { get(): Promise<P>; set(p: P): Promise<void> }
  /** The writer's GitHub token now. */
  githubToken(): string | undefined
  /** Present only when the page keeps the token itself. */
  setGithubToken?: (token: string | undefined) => Promise<void>
  /** The message of the model's last failed call since `clearModelError`. */
  modelError(): string | undefined
  clearModelError(): void
  spentUsd(): number
  spend: { snapshot(): SpendSnapshot; subscribe(listener: () => void): () => void }
  /** Dollars and calls for each kind of call, biggest first. */
  spendByType(): { id: string; usd: number; calls: number }[]
  /** Back to defaults after the stored data was deleted: nothing spent, no cap, the default models, the host's token. */
  reset(): void
}

export async function createWriteConnection<P extends { spendCapUsd?: number }>(o: WriteConnectionOptions<P>): Promise<WriteConnection<P>> {
  let chatModel = await savedText(o.store, o.keys.chat, o.defaults.chat)
  let autoModel = await savedText(o.store, o.keys.auto, o.defaults.auto)
  let githubToken = o.githubToken
  const tokenKey = o.keepGithubToken ? o.keys.githubToken : undefined
  if (tokenKey) {
    const kept = await o.store.getSetting(tokenKey)
    if (typeof kept === 'string' && kept.trim()) githubToken = kept.trim()
  }
  const meter = await createSpendMeter(o.store, { backend: o.backend, model: chatModel }, o.keys.spend)
  if (o.onUsage) {
    const record = meter.record.bind(meter)
    meter.record = async (usage, callType, model) => { o.onUsage!({ backend: o.backend, callType, model, ...usage }); return record(usage, callType, model) }
  }
  let cap = (await o.loadPermissions()).spendCapUsd
  let lastModelError: string | undefined
  const getCap = (): number | undefined => cap
  const capped = o.callTypes ? createCappedClient(o.llm, meter, { getCapUsd: getCap, ...o.callTypes }) : withSpendCap(o.llm, meter, getCap)
  const llm = rememberErrors(capped, (m) => { lastModelError = m })
  return {
    llm,
    meter,
    models: {
      chat: () => chatModel,
      auto: () => autoModel,
      async setChat(model) {
        const m = model.trim()
        if (!m) return
        chatModel = m
        o.onChatModel?.(m)
        await o.store.setSetting(o.keys.chat, m)
      },
      async setAuto(model) {
        const m = model.trim()
        if (!m) return
        autoModel = m
        await o.store.setSetting(o.keys.auto, m)
      },
      suggestions: o.suggestions,
    },
    permissions: {
      get: () => o.loadPermissions(),
      async set(p) {
        await o.savePermissions(p)
        cap = p.spendCapUsd
      },
    },
    githubToken: () => githubToken,
    setGithubToken: tokenKey
      ? async (token) => {
          githubToken = token?.trim() || undefined
          await o.store.setSetting(tokenKey, githubToken ?? '')
        }
      : undefined,
    modelError: () => lastModelError,
    clearModelError: () => { lastModelError = undefined },
    spentUsd: () => meter.spentUsd(),
    spend: { snapshot: () => meter.snapshot(), subscribe: (l) => meter.subscribe(l) },
    spendByType: () => Object.entries(meter.byType()).map(([id, v]) => ({ id, ...v })).sort((a, b) => b.usd - a.usd),
    reset() {
      meter.reset()
      cap = undefined
      chatModel = o.defaults.chat
      autoModel = o.defaults.auto
      o.onChatModel?.(o.defaults.chat)
      githubToken = o.githubToken
    },
  }
}

/** What a chat turn says when it did not finish: the model's own error when a call failed, else the turn's reason, else that no reason was given; then the hint for this backend. */
export function unansweredReply(args: { modelError?: string; reason?: string; hint: string; advised?: (why: string) => boolean }): string {
  const why = args.modelError ?? args.reason
  // A reason that already says what to do is not followed by the hint.
  return why ? `I could not answer: ${why.replace(/[.\s]+$/, '')}.${why.includes(SPEND_CAP_ADVICE) || why.includes(RATE_LIMITED_MARK) || args.advised?.(why) ? '' : ` ${args.hint}`}` : `I could not answer, and the model gave no reason. ${args.hint}`
}

// ---- the chat of a writing page

export interface WriteTurnPorts<R extends { status: string; reply?: string | null; reason?: string }> {
  /** Makes the article the one the chat talks about. */
  setActive(articleId: string): Promise<void>
  chatModel(): string
  clearModelError(): void
  modelError(): string | undefined
  /** One turn of the assistant. */
  turn(message: string, options: { signal?: AbortSignal; onToken?: (token: string) => void }): Promise<R>
  /** What a failed call tells the writer to try (by backend). */
  hint: string
  /** Whether a failure's own words already say what to do. */
  advised?(why: string): boolean
}

/** One chat turn about the article now open: the reply, the model that answered, and `stopped` when the writer stopped it. A turn with no reply says why (see `unansweredReply`). */
export async function writeChatTurn<R extends { status: string; reply?: string | null; reason?: string }>(
  ports: WriteTurnPorts<R>,
  message: string,
  activeArticleId: string | undefined,
  live?: { onToken?: (token: string) => void; signal?: AbortSignal },
): Promise<{ reply: string; model: string; stopped?: boolean; /** A model call was made and failed. */ failed?: boolean }> {
  if (activeArticleId) await ports.setActive(activeArticleId)
  const used = ports.chatModel()
  ports.clearModelError()
  let result: R
  try {
    result = await ports.turn(message, { ...(live?.signal ? { signal: live.signal } : {}), ...(live?.onToken ? { onToken: live.onToken } : {}) })
  } catch (err) {
    // The assistant throws when the model cannot be reached at all. The writer is told why; anything that is not a failed call stays an error.
    const modelError = ports.modelError()
    if (!modelError || live?.signal?.aborted) throw err
    return { reply: unansweredReply({ modelError, hint: ports.hint, advised: ports.advised }), model: used, failed: true }
  }
  if (result.status === 'cancelled') return { reply: 'Stopped.', model: used, stopped: true }
  if (result.reply != null) return { reply: result.reply, model: used }
  const modelError = ports.modelError()
  return { reply: unansweredReply({ modelError, reason: result.reason, hint: ports.hint, advised: ports.advised }), model: used, ...(modelError ? { failed: true } : {}) }
}

/**
 * Only the recording half of a chat turn, for a message that asks for an edit, a draft or suggestions: what the writer says is kept in the article's
 * record as in any turn, but no reply is written. A stop is honoured at once (the call itself finishes in the background and keeps what the writer
 * said, which is harmless). `recorded` is false when the record could not be made.
 */
export async function writeRecordTurn(
  ports: { setActive(articleId: string): Promise<void>; chatModel(): string; record(message: string): Promise<{ status: string }>; race(work: Promise<{ status: string }>, signal?: AbortSignal): Promise<{ status: string } | 'stopped'> },
  message: string,
  activeArticleId: string | undefined,
  live?: { signal?: AbortSignal },
): Promise<{ model: string; recorded: boolean; stopped?: boolean }> {
  if (activeArticleId) await ports.setActive(activeArticleId)
  const used = ports.chatModel()
  const outcome = await ports.race(ports.record(message), live?.signal)
  if (outcome === 'stopped') return { model: used, recorded: false, stopped: true }
  return { model: used, recorded: outcome.status === 'captured' || outcome.status === 'off' }
}
