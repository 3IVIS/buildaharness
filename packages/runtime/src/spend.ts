// Spend: what model calls have cost, and the caps that stop further ones. Two shapes are in use: a meter wrapped around a
// client (counts and caps call by call) and a per-session ledger checked before each turn.
import type { ChatMessage, ChatOptions, ILLMClient, TokenUsage, ToolDefinition } from './llm-client'
import { upperBoundCostUsd, costOfUsage, withCostEstimate, type ModelPricing } from './pricing'

export interface SpendStore {
  getSetting(key: string): Promise<unknown>
  setSetting(key: string, value: unknown): Promise<void>
}

/** The words a refusal for the cap ends with: they say where to fix it, so no other advice is added after them. */
export const SPEND_CAP_ADVICE = 'Raise it in Settings to continue.'

/** Dollars with two decimals, or with enough to show an amount under a cent. */
const dollars = (n: number): string => (n > 0 && n < 0.01 ? String(Number(n.toPrecision(2))) : n.toFixed(2))

export class SpendCapReachedError extends Error {
  constructor(readonly capUsd: number, readonly spentUsd: number) {
    super(`The spending cap of $${dollars(capUsd)} has been reached ($${dollars(spentUsd)} spent). ${SPEND_CAP_ADVICE}`)
    this.name = 'SpendCapReachedError'
  }
}

/** Running total of what the model calls cost, persisted so a reload does not reset the cap. */
export interface SpendMeter {
  spentUsd(): number
  /** `model` is the model that made the call; it is priced by that model, falling back to the meter's default. */
  record(usage: CountedUsage, callType?: string, model?: string): Promise<void>
  /** Dollars and number of calls so far for each kind of call (the chat, the claim check, ...). Calls made before this was kept are in the total only. */
  byType(): Record<string, { usd: number; calls: number }>
  /** Throws SpendCapReachedError when the cap is set and reached. */
  assertWithinCap(capUsd: number | undefined): void
  /** Back to nothing spent, after the stored totals were deleted. */
  reset(): void
  /** Dollars, tokens and calls counted so far, earlier visits included. A caller takes one before and one after a request to know what that request cost. */
  snapshot(): SpendSnapshot
  /** Called after every counted call and after a reset, so what is shown follows the real total. Returns the way to stop listening. */
  subscribe(listener: () => void): () => void
}

/** `cachedTokens` is the part of the input that came from the provider's cache; absent until some call has reported it (a backend that does not report it is not the same as none cached). */
/** `estimatedInputTokens` is the part of `inputTokens` that was worked out from the size of the requests because the backend reported far fewer than they held, or nothing at all. */
export interface SpendSnapshot { usd: number; inputTokens: number; outputTokens: number; calls: number; cachedTokens?: number; estimatedInputTokens?: number }

/** Token counts as the meter takes them: `estimated` marks an input count that was worked out from the request, not reported; `unreported` a call whose client said nothing at all. */
export type CountedUsage = TokenUsage & { estimated?: boolean; unreported?: boolean }

/** About four characters to a token: a rough size for a request, used only when the backend's own count cannot be believed. */
export function estimateInputTokens(messages: readonly ChatMessage[]): number {
  return Math.ceil(messages.reduce((n, m) => n + m.content.length, 0) / 4)
}

const MIN_ESTIMATED_TOKENS = 200

/**
 * A backend (a proxy that drops them, say) can report a handful of input tokens for a request that holds thousands. Then the input is counted by the size
 * of the request, so the cost and the cap are not understated, and the count is marked as estimated. A count that is plausible is left as reported.
 */
export function withEstimatedInput(usage: TokenUsage, messages: readonly ChatMessage[]): CountedUsage {
  const guess = estimateInputTokens(messages)
  if (guess < MIN_ESTIMATED_TOKENS || usage.inputTokens >= guess / 4) return usage
  return { ...usage, inputTokens: guess, cachedInputTokens: undefined, cacheWriteTokens: undefined, estimated: true }
}

/** The store keys a meter keeps its totals under; a product with its own totals names its own. `usage` (tokens and calls) is `<total>:usage` unless named. */
export interface SpendStoreKeys { total: string; byType: string; usage?: string }

const DEFAULT_KEYS: SpendStoreKeys = { total: 'spend:total-usd', byType: 'spend:by-type' }

export async function createSpendMeter(store: SpendStore, pricing: ModelPricing, keys: SpendStoreKeys = DEFAULT_KEYS): Promise<SpendMeter> {
  const saved = await store.getSetting(keys.total)
  let total = typeof saved === 'number' && Number.isFinite(saved) ? saved : 0
  const savedTypes = await store.getSetting(keys.byType)
  const types: Record<string, { usd: number; calls: number }> = {}
  if (savedTypes && typeof savedTypes === 'object') {
    for (const [k, v] of Object.entries(savedTypes as Record<string, { usd?: unknown; calls?: unknown }>)) {
      if (typeof v?.usd === 'number' && Number.isFinite(v.usd) && typeof v.calls === 'number') types[k] = { usd: v.usd, calls: v.calls }
    }
  }
  // The token and call counts are kept too, or a reload would show them starting again beside a dollar figure that carries on.
  const usageKey = keys.usage ?? `${keys.total}:usage`
  const savedUsage = (await store.getSetting(usageKey)) as Partial<Record<'inputTokens' | 'outputTokens' | 'cachedTokens' | 'estimatedInputTokens' | 'calls', unknown>> | undefined
  const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0)
  let inputTokens = count(savedUsage?.inputTokens)
  let outputTokens = count(savedUsage?.outputTokens)
  let cachedTokens: number | undefined = typeof savedUsage?.cachedTokens === 'number' ? count(savedUsage.cachedTokens) : undefined
  let estimatedTokens = count(savedUsage?.estimatedInputTokens)
  let calls = count(savedUsage?.calls)
  const listeners = new Set<() => void>()
  const notify = (): void => { for (const l of listeners) { try { l() } catch { /* a listener's failure must not stop the count */ } } }
  return {
    spentUsd: () => total,
    snapshot: () => ({ usd: total, inputTokens, outputTokens, calls, cachedTokens, ...(estimatedTokens > 0 ? { estimatedInputTokens: estimatedTokens } : {}) }),
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener) } },
    byType: () => ({ ...types }),
    async record(usage, callType, model) {
      const cost = costOfUsage(usage, pricing, model)
      total += cost
      inputTokens += usage.inputTokens
      outputTokens += usage.outputTokens
      if (usage.estimated) estimatedTokens += usage.inputTokens
      if (usage.cachedInputTokens !== undefined) cachedTokens = (cachedTokens ?? 0) + usage.cachedInputTokens
      calls += 1
      notify()
      if (callType) types[callType] = { usd: (types[callType]?.usd ?? 0) + cost, calls: (types[callType]?.calls ?? 0) + 1 }
      await store.setSetting(keys.total, total)
      await store.setSetting(usageKey, { inputTokens, outputTokens, calls, ...(cachedTokens !== undefined ? { cachedTokens } : {}), estimatedInputTokens: estimatedTokens })
      if (callType) await store.setSetting(keys.byType, types)
    },
    assertWithinCap(capUsd) {
      if (capUsd !== undefined && total >= capUsd) throw new SpendCapReachedError(capUsd, total)
    },
    reset() {
      total = 0
      for (const k of Object.keys(types)) delete types[k]
      inputTokens = 0
      outputTokens = 0
      cachedTokens = undefined
      estimatedTokens = 0
      calls = 0
      notify()
    },
  }
}

/** Calls of one kind that a run is about to make, with a rough size for one of them, used while there is no history of that kind. */
export interface PlannedCalls { callType: string; calls: number; inputTokens: number; outputTokens: number; seconds: number }

/** Calls of one kind needed before its own average cost is used instead of the price table. */
const MIN_CALLS_FOR_AVERAGE = 3

/**
 * About what a run will cost and how long it will take: the average of this person's earlier calls of each kind, or the price table and the
 * rough size while there are too few. `usd` is absent when no price is known (and on the claude CLI without history), never zero for unknown.
 */
export function estimateRun(planned: readonly PlannedCalls[], history: { byType: Record<string, { usd: number; calls: number }>; msPerCall?: number }, pricing: ModelPricing): { usd?: number; seconds: number; calls: number } {
  let usd: number | undefined = 0
  let seconds = 0
  let calls = 0
  for (const p of planned) {
    if (p.calls <= 0) continue
    const past = history.byType[p.callType]
    const each = past && past.calls >= MIN_CALLS_FOR_AVERAGE && past.usd > 0
      ? past.usd / past.calls
      : pricing.backend === 'claude-cli' ? undefined : withCostEstimate({ inputTokens: p.inputTokens, outputTokens: p.outputTokens }, pricing).costUsd
    usd = usd === undefined || each === undefined ? undefined : usd + each * p.calls
    seconds += (history.msPerCall ? history.msPerCall / 1000 : p.seconds) * p.calls
    calls += p.calls
  }
  return { ...(usd !== undefined && calls > 0 ? { usd } : {}), seconds, calls }
}

/** "about $0.12, 1 min". */
export function describeEstimate(e: { usd?: number; seconds: number }): string {
  const time = e.seconds < 90 ? `${Math.max(5, Math.round(e.seconds / 5) * 5)} s` : `${Math.round(e.seconds / 60)} min`
  const money = e.usd === undefined ? undefined : e.usd < 0.01 ? 'under $0.01' : `$${e.usd.toFixed(2)}`
  return `about ${money ? `${money}, ` : ''}${time}`
}

export interface SpendCapOptions {
  /** Names the kind of call, for the per-kind totals. */
  classify?: (messages: readonly ChatMessage[]) => string
  /** Kinds whose conversation is sent again at each step, so the provider is asked to cache it. */
  cachedTypes?: readonly string[]
}

/**
 * Wraps a client so every call is counted, and no call starts once the cap is reached. A caller whose steps fail closed
 * on an error degrades to "not done", never to a wrong result.
 *
 * A call that answers without ever calling `onUsage` is counted by the size of its request and reply (about four characters
 * to a token, marked as estimated), so a client that reports nothing cannot spend past the cap for free. A call that throws
 * before answering is not counted.
 */
export function withSpendCap(inner: ILLMClient, meter: SpendMeter, getCap: () => number | undefined, { classify, cachedTypes = [] }: SpendCapOptions = {}): ILLMClient {
  // The meter's writes are awaited before a call returns, so a total is saved by the time the caller sees the answer (a process that is
  // stopped straight after a call does not lose that call's cost). The in-memory total, and so the cap, were always exact at once.
  const pending = new Set<Promise<unknown>>()
  const settled = async (): Promise<void> => {
    while (pending.size > 0) await Promise.allSettled([...pending])
  }
  const record = (usage: CountedUsage, type: string | undefined, model: string | undefined): void => {
    const write = meter.record(usage, type, model).catch(() => undefined).finally(() => pending.delete(write))
    pending.add(write)
  }
  const counted = (messages: ChatMessage[], o?: ChatOptions, tools?: ToolDefinition[]) => {
    const type = classify?.(messages)
    let reported = false
    // a client that cannot cache the prompt ignores this
    const options: ChatOptions = {
      ...(type !== undefined && cachedTypes.includes(type) ? { cachePrompt: true } : {}),
      ...o,
      onUsage: (u) => {
        reported = true
        record(withEstimatedInput(u, messages), type, o?.model)
        o?.onUsage?.(u)
      },
    }
    const countIfSilent = (replyChars: number): void => {
      if (reported) return
      const toolTokens = tools?.length ? Math.ceil(JSON.stringify(tools).length / 4) : 0
      record({ inputTokens: estimateInputTokens(messages) + toolTokens, outputTokens: Math.ceil(replyChars / 4), estimated: true, unreported: true }, type, o?.model)
    }
    return { options, countIfSilent }
  }
  return {
    // A client that cannot take tool definitions (the claude CLI) must still say so through the cap, or a caller would call it with tools.
    ...(inner.nativeToolCalls === false ? { nativeToolCalls: false as const } : {}),
    async *callChat(messages: ChatMessage[], options?: ChatOptions) {
      meter.assertWithinCap(getCap())
      const call = counted(messages, options)
      let replyChars = 0
      let failed = false
      try {
        for await (const chunk of inner.callChat(messages, call.options)) {
          replyChars += chunk.length
          yield chunk
        }
      } catch (e) {
        failed = true
        throw e
      } finally {
        // also reached when the caller stops reading early: what was streamed had been paid for
        if (!failed || replyChars > 0) call.countIfSilent(replyChars)
        await settled()
      }
    },
    async callChatSync(messages: ChatMessage[], options?: ChatOptions) {
      meter.assertWithinCap(getCap())
      const call = counted(messages, options)
      const text = await inner.callChatSync(messages, call.options)
      call.countIfSilent(text.length)
      await settled()
      return text
    },
    async callChatStructured(messages: ChatMessage[], tools?: ToolDefinition[], options?: ChatOptions) {
      meter.assertWithinCap(getCap())
      const call = counted(messages, options, tools)
      const result = await inner.callChatStructured(messages, tools, call.options)
      call.countIfSilent(result.content.length + (result.toolCalls?.length ? JSON.stringify(result.toolCalls).length : 0))
      await settled()
      return result
    },
  }
}

export interface SpendCapConfig {
  /** Undefined = unbounded, today's default behavior. */
  sessionCostLimitUsd?: number
  /**
   * Optional secondary ceiling on completed turns this session (not raw internal LLM call
   * count — a single turn can make several real LLM calls of its own, e.g. decomposition +
   * tool-loop round trips, and none of those sub-calls can trigger a mid-turn refusal per
   * checkSpendCap's "pre-turn only" contract, so counting at that finer grain would have
   * nothing to enforce against). Named sessionCallLimit to match the review's own "dollar/call
   * ceiling" framing (§11).
   */
  sessionCallLimit?: number
}

export interface SpendState {
  cumulativeCostUsd: number
  cumulativeCalls: number
  /** Tracked alongside cumulativeCostUsd (same cross-turn, cross-session lifetime) so /cost's
   * token tally and its dollar/ceiling figures always describe the same scope — previously the
   * token counts lived only in cli.ts's in-process `sessionUsage`, which resets on /new (and on
   * every fresh process) while this store does not, producing a "0 in / 0 out tokens" line next
   * to a real nonzero dollar cost once any turn had run before the current /new. */
  cumulativeInputTokens: number
  cumulativeOutputTokens: number
}

export const EMPTY_SPEND_STATE: SpendState = {
  cumulativeCostUsd: 0,
  cumulativeCalls: 0,
  cumulativeInputTokens: 0,
  cumulativeOutputTokens: 0,
}

export type SpendCapCheck = { allowed: true } | { allowed: false; reason: string }

/** What a surface tells the user to do about a reached ceiling; appended to the reason. */
export interface SpendCapHints { cost?: string; calls?: string }

/** Called before a turn's first model call. A turn already in flight is never interrupted. */
export function checkSpendCap(state: SpendState, config: SpendCapConfig, hints: SpendCapHints = {}): SpendCapCheck {
  if (config.sessionCostLimitUsd !== undefined && state.cumulativeCostUsd >= config.sessionCostLimitUsd) {
    return {
      allowed: false,
      reason: `Session cost ceiling reached: $${state.cumulativeCostUsd.toFixed(4)} spent, ceiling is $${config.sessionCostLimitUsd.toFixed(4)}.${hints.cost ? ` ${hints.cost}` : ''}`,
    }
  }
  if (config.sessionCallLimit !== undefined && state.cumulativeCalls >= config.sessionCallLimit) {
    return {
      allowed: false,
      reason: `Session turn-count ceiling reached: ${state.cumulativeCalls} turns completed, ceiling is ${config.sessionCallLimit}.${hints.calls ? ` ${hints.calls}` : ''}`,
    }
  }
  return { allowed: true }
}

/** The ledger after one more turn. `completed: false` adds what an unfinished turn spent without counting it towards the turn ceiling. */
export function addTurnToSpend(state: SpendState, usage: TokenUsage | undefined, pricing: ModelPricing, options: { completed?: boolean } = {}): SpendState {
  // No price known for the model: counted at the highest known price (see upperBoundCostUsd), never as free. The claude CLI is exempt.
  const costUsd = !usage ? 0 : withCostEstimate(usage, pricing).costUsd ?? (pricing.backend === 'claude-cli' ? 0 : upperBoundCostUsd(usage))
  return {
    cumulativeCostUsd: state.cumulativeCostUsd + costUsd,
    cumulativeCalls: state.cumulativeCalls + (options.completed === false ? 0 : 1),
    cumulativeInputTokens: state.cumulativeInputTokens + (usage?.inputTokens ?? 0),
    cumulativeOutputTokens: state.cumulativeOutputTokens + (usage?.outputTokens ?? 0),
  }
}

/**
 * A spending cap as typed in a box: empty is no limit, a positive amount is the cap, anything else is not a cap (`ok` false), so a screen
 * can keep the cap it had rather than lift it on a typo.
 */
export function readSpendCap(text: string): { ok: true; capUsd: number | undefined } | { ok: false } {
  const trimmed = text.trim()
  if (trimmed === '') return { ok: true, capUsd: undefined }
  const n = Number(trimmed)
  return Number.isFinite(n) && n > 0 ? { ok: true, capUsd: n } : { ok: false }
}
