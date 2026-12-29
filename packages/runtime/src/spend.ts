// Spend: what model calls have cost, and the caps that stop further ones. Two shapes are in use: a meter wrapped around a
// client (counts and caps call by call) and a per-session ledger checked before each turn.
import type { ChatMessage, ChatOptions, ILLMClient, TokenUsage, ToolDefinition } from './llm-client'
import { upperBoundCostUsd, costOfUsage, withCostEstimate, type ModelPricing } from './pricing'

export interface SpendStore {
  getSetting(key: string): Promise<unknown>
  setSetting(key: string, value: unknown): Promise<void>
  /**
   * Runs `work` while no one else who shares this store does (other tabs, other processes). A meter adds to the stored total
   * under it. Without it the browser's Web Locks are used where there are any, else a queue in this process only: then two
   * processes that save at the same moment can lose one of the two amounts.
   */
  withLock?<T>(name: string, work: () => Promise<T>): Promise<T>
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

/** The last total could not be saved (or read back), so a cap cannot be relied on: no further capped call starts until it can. */
export class SpendNotSavedError extends SpendCapReachedError {
  constructor(capUsd: number, spentUsd: number) {
    super(capUsd, spentUsd)
    this.name = 'SpendNotSavedError'
    this.message = `What has been spent could not be saved, so the spending cap of $${dollars(capUsd)} cannot be relied on and no call was started ($${dollars(spentUsd)} spent). Free some storage or try again.`
  }
}

/** A call waited too long for the calls before it to finish. It was not started. */
export class SpendBusyError extends SpendCapReachedError {
  constructor(capUsd: number, spentUsd: number) {
    super(capUsd, spentUsd)
    this.name = 'SpendBusyError'
    this.message = `Other model calls that could use the rest of the spending cap of $${dollars(capUsd)} are still running, so this one was not started. Try again when they have finished.`
  }
}

/**
 * Room held under a cap. `release` gives it back once the call is counted. `pause` says the call's stream is waiting for its
 * reader, and returns what to run when the reader asks for more. `wait` settles when waiting calls should look again;
 * `stalled`: every call waited for has been paused so long that its reader may be the one waiting, so waiting cannot help.
 */
export type SpendReservation = { release: () => void; pause?: () => () => void } | { wait: Promise<void>; stalled?: boolean }

/** How long a stream may sit unread before a call that would have to wait for it is refused. */
const STALLED_STREAM_MS = 10_000

/** Running total of what the model calls cost, persisted so a reload does not reset the cap. */
export interface SpendMeter {
  spentUsd(): number
  /** `model` is the model that made the call; it is priced by that model, falling back to the meter's default. */
  record(usage: CountedUsage, callType?: string, model?: string): Promise<void>
  /** Dollars and number of calls so far for each kind of call (the chat, the claim check, ...). Calls made before this was kept are in the total only. */
  byType(): Record<string, { usd: number; calls: number }>
  /** Throws SpendCapReachedError when the cap is set and reached, SpendNotSavedError when the total could not be saved. */
  assertWithinCap(capUsd: number | undefined): void
  /** Reads what others have added to the stored total, and saves what a failed write left unsaved. Never rejects. */
  refresh?(): Promise<void>
  /**
   * Holds room for a call of about the expected size before it starts. `reentrant`: the call may itself make further calls
   * on this meter (it runs tools for the model), so those do not wait for it.
   */
  reserve?(capUsd: number, expected: TokenUsage, model?: string, reentrant?: boolean): SpendReservation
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

/** A count or amount that can be added to a total: a finite number of zero or more. */
const isAmount = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0

/** The usage with every unusable field removed or set to 0, so one malformed report cannot turn a total into NaN. */
function cleanUsage(usage: CountedUsage): CountedUsage {
  const clean: CountedUsage = { ...usage, inputTokens: isAmount(usage.inputTokens) ? usage.inputTokens : 0, outputTokens: isAmount(usage.outputTokens) ? usage.outputTokens : 0 }
  for (const k of ['costUsd', 'cachedInputTokens', 'cacheWriteTokens'] as const) {
    if (clean[k] !== undefined && !isAmount(clean[k])) delete clean[k]
  }
  return clean
}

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

type Totals = Record<string, { usd: number; calls: number }>
interface UsageCounts { inputTokens: number; outputTokens: number; calls: number; cachedTokens?: number; estimatedInputTokens: number }

const readCount = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0)

function readTypes(saved: unknown): Totals {
  const types: Totals = {}
  if (saved && typeof saved === 'object') {
    for (const [k, v] of Object.entries(saved as Record<string, { usd?: unknown; calls?: unknown }>)) {
      if (typeof v?.usd === 'number' && Number.isFinite(v.usd) && typeof v.calls === 'number') types[k] = { usd: v.usd, calls: v.calls }
    }
  }
  return types
}

function readUsageCounts(saved: unknown): UsageCounts {
  const v = (saved ?? {}) as Partial<Record<keyof UsageCounts, unknown>>
  return {
    inputTokens: readCount(v.inputTokens),
    outputTokens: readCount(v.outputTokens),
    calls: readCount(v.calls),
    cachedTokens: typeof v.cachedTokens === 'number' ? readCount(v.cachedTokens) : undefined,
    estimatedInputTokens: readCount(v.estimatedInputTokens),
  }
}

const noCounts = (): UsageCounts => ({ inputTokens: 0, outputTokens: 0, calls: 0, cachedTokens: undefined, estimatedInputTokens: 0 })

function addCounts(a: UsageCounts, b: UsageCounts): UsageCounts {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    calls: a.calls + b.calls,
    cachedTokens: a.cachedTokens === undefined && b.cachedTokens === undefined ? undefined : (a.cachedTokens ?? 0) + (b.cachedTokens ?? 0),
    estimatedInputTokens: a.estimatedInputTokens + b.estimatedInputTokens,
  }
}

function addTypes(a: Totals, b: Totals): Totals {
  const out: Totals = { ...a }
  for (const [k, v] of Object.entries(b)) out[k] = { usd: (out[k]?.usd ?? 0) + v.usd, calls: (out[k]?.calls ?? 0) + v.calls }
  return out
}

/** What is held under a cap, shared by every meter in this process over one store and total. */
interface Holding { held: Set<{ usd: number; reentrant: boolean; stalled?: boolean }>; largestUsd: number; counted: boolean; waiters: (() => void)[] }

const holdings = new WeakMap<SpendStore, Map<string, Holding>>()
function holdingOf(store: SpendStore, key: string): Holding {
  let byKey = holdings.get(store)
  if (!byKey) holdings.set(store, (byKey = new Map()))
  let h = byKey.get(key)
  if (!h) byKey.set(key, (h = { held: new Set(), largestUsd: 0, counted: false, waiters: [] }))
  return h
}

const storeQueues = new WeakMap<SpendStore, Promise<unknown>>()
function underLock<T>(store: SpendStore, name: string, work: () => Promise<T>): Promise<T> {
  if (store.withLock) return store.withLock(name, work)
  const locks = (globalThis as { navigator?: { locks?: { request<R>(name: string, callback: () => Promise<R>): Promise<R> } } }).navigator?.locks
  const queued = (): Promise<T> => {
    const run = (storeQueues.get(store) ?? Promise.resolve()).then(work)
    storeQueues.set(store, run.then(() => undefined, () => undefined))
    return run
  }
  if (!locks) return queued()
  // Where the page may not take a lock (Firefox in a sandboxed frame) the save still has to happen, or every further capped call
  // is refused. `ran` keeps a failure of the work itself from running it a second time.
  let ran = false
  return (async () => locks.request(name, () => { ran = true; return work() }))().catch((e: unknown) => {
    if (ran) throw e
    return queued()
  })
}

export async function createSpendMeter(store: SpendStore, pricing: ModelPricing, keys: SpendStoreKeys = DEFAULT_KEYS): Promise<SpendMeter> {
  // The token and call counts are kept too, or a reload would show them starting again beside a dollar figure that carries on.
  const usageKey = keys.usage ?? `${keys.total}:usage`
  const readTotal = async (): Promise<number> => {
    const saved = await store.getSetting(keys.total)
    return typeof saved === 'number' && Number.isFinite(saved) ? saved : 0
  }
  let total = await readTotal()
  let types = readTypes(await store.getSetting(keys.byType))
  let counts = readUsageCounts(await store.getSetting(usageKey))
  // What this meter has counted and not yet added to the store.
  let unsavedUsd = 0
  let unsavedCounts: UsageCounts | undefined
  let unsavedTypes: Totals | undefined
  let saveFailed = false
  const holding = holdingOf(store, keys.total)
  const listeners = new Set<() => void>()
  const notify = (): void => { for (const l of listeners) { try { l() } catch { /* a listener's failure must not stop the count */ } } }

  /** Read, add, write, under the lock: another meter on the same store keeps what it added. Each part is cleared only once written. */
  const save = (): Promise<void> => underLock(store, `buildaharness:spend:${keys.total}`, async () => {
    try {
      if (unsavedUsd > 0 || unsavedCounts) {
        const adding = unsavedUsd
        unsavedUsd = 0
        try {
          const sum = (await readTotal()) + adding
          await store.setSetting(keys.total, sum)
          total = Math.max(total, sum + unsavedUsd)
        } catch (e) {
          unsavedUsd += adding
          throw e
        }
      }
      if (unsavedCounts) {
        const adding = unsavedCounts
        unsavedCounts = undefined
        try {
          const sum = addCounts(readUsageCounts(await store.getSetting(usageKey)), adding)
          await store.setSetting(usageKey, { inputTokens: sum.inputTokens, outputTokens: sum.outputTokens, calls: sum.calls, ...(sum.cachedTokens !== undefined ? { cachedTokens: sum.cachedTokens } : {}), estimatedInputTokens: sum.estimatedInputTokens })
        } catch (e) {
          unsavedCounts = unsavedCounts ? addCounts(adding, unsavedCounts) : adding
          throw e
        }
      }
      if (unsavedTypes) {
        const adding = unsavedTypes
        unsavedTypes = undefined
        try {
          await store.setSetting(keys.byType, addTypes(readTypes(await store.getSetting(keys.byType)), adding))
        } catch (e) {
          unsavedTypes = unsavedTypes ? addTypes(adding, unsavedTypes) : adding
          throw e
        }
      }
      saveFailed = false
    } catch (e) {
      saveFailed = true
      throw e
    }
  })

  return {
    spentUsd: () => total,
    snapshot: () => ({ usd: total, inputTokens: counts.inputTokens, outputTokens: counts.outputTokens, calls: counts.calls, cachedTokens: counts.cachedTokens, ...(counts.estimatedInputTokens > 0 ? { estimatedInputTokens: counts.estimatedInputTokens } : {}) }),
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener) } },
    byType: () => ({ ...types }),
    async record(reported, callType, model) {
      const usage = cleanUsage(reported)
      const priced = costOfUsage(usage, pricing, model)
      const cost = isAmount(priced) ? priced : 0
      const one: UsageCounts = { inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, calls: 1, cachedTokens: usage.cachedInputTokens, estimatedInputTokens: usage.estimated ? usage.inputTokens : 0 }
      total += cost
      counts = addCounts(counts, one)
      holding.counted = true
      holding.largestUsd = Math.max(holding.largestUsd, cost)
      unsavedUsd += cost
      unsavedCounts = unsavedCounts ? addCounts(unsavedCounts, one) : one
      if (callType) {
        const typed = { [callType]: { usd: cost, calls: 1 } }
        types = addTypes(types, typed)
        unsavedTypes = addTypes(unsavedTypes ?? {}, typed)
      }
      notify()
      await save()
    },
    async refresh() {
      try {
        if (unsavedUsd > 0 || unsavedCounts || unsavedTypes) return await save()
        const stored = await readTotal()
        total = Math.max(total, stored + unsavedUsd)
        saveFailed = false
      } catch {
        saveFailed = true
      }
    },
    reserve(capUsd, expected, model, reentrant = false) {
      const estimate = costOfUsage(cleanUsage(expected), pricing, model)
      // At least as much as the dearest call so far: a request's size says little about what a provider bills.
      const usd = Math.max(isAmount(estimate) ? estimate : 0, holding.largestUsd)
      const blockers = [...holding.held].filter((h) => !h.reentrant)
      const heldUsd = [...holding.held].reduce((n, h) => n + h.usd, 0)
      // Nothing to wait for: the call may start while less than the cap is spent. Otherwise it starts beside the others only
      // when all of them fit, and not before one call has been counted (there is nothing to go by until then).
      if (blockers.length > 0 && (!holding.counted || total + heldUsd + usd > capUsd)) {
        return { wait: new Promise<void>((done) => holding.waiters.push(done)), stalled: blockers.every((h) => h.stalled) }
      }
      const mine: { usd: number; reentrant: boolean; stalled?: boolean } = { usd, reentrant }
      holding.held.add(mine)
      const wake = (): void => { for (const done of holding.waiters.splice(0)) done() }
      return {
        release() {
          if (holding.held.delete(mine)) wake()
        },
        pause() {
          const timer = setTimeout(() => { mine.stalled = true; wake() }, STALLED_STREAM_MS)
          ;(timer as { unref?: () => void }).unref?.()
          return () => {
            clearTimeout(timer)
            mine.stalled = false
          }
        },
      }
    },
    assertWithinCap(capUsd) {
      if (capUsd !== undefined && total >= capUsd) throw new SpendCapReachedError(capUsd, total)
      if (capUsd !== undefined && saveFailed) throw new SpendNotSavedError(capUsd, total)
    },
    reset() {
      total = 0
      types = {}
      counts = noCounts()
      unsavedUsd = 0
      unsavedCounts = undefined
      unsavedTypes = undefined
      saveFailed = false
      holding.largestUsd = 0
      holding.counted = false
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
  /** How long a call waits for the calls before it before it is refused (default 10 minutes). */
  maxWaitMs?: number
}

/** The reply length assumed for a call that names no `maxTokens`, when room is held for it under a cap. */
const ASSUMED_REPLY_TOKENS = 4096

/** Waits for `held`, giving up when the call is stopped or the wait is too long. */
function waitFor(held: Promise<void>, ms: number, signal: AbortSignal | undefined, giveUp: () => Error): Promise<void> {
  return new Promise((resolve, reject) => {
    const stopped = (): void => done(() => reject(signal!.reason ?? giveUp()))
    const timer = setTimeout(() => done(() => reject(giveUp())), ms)
    const done = (then: () => void): void => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', stopped)
      then()
    }
    if (signal?.aborted) return stopped()
    signal?.addEventListener('abort', stopped)
    void held.then(() => done(resolve))
  })
}

/**
 * Wraps a client so every call is counted, and no call starts once the cap is reached. A caller whose steps fail closed
 * on an error degrades to "not done", never to a wrong result.
 *
 * While a cap is set, room is held for each call before it starts and given back when it is counted. Calls run side by side
 * only when their expected costs fit under the cap together; otherwise they wait and are checked again. A call that may
 * start is not cut short, so the total can end above the cap by what the calls already running cost beyond what was held
 * for them.
 *
 * A streamed call holds its room until the stream ends, also while its reader does something else between chunks. A call
 * made from inside that loop starts if it fits beside the stream; if it would have to wait for it, it is refused with
 * SpendBusyError once the stream has sat unread for ten seconds, since waiting could never end. That includes the first
 * call a meter has counted nothing before: finish reading the stream, then make the second call.
 *
 * A call that answers without ever calling `onUsage` is counted by the size of its request and reply (about four characters
 * to a token, marked as estimated), so a client that reports nothing cannot spend past the cap for free. A call that throws
 * before answering is not counted.
 */
export function withSpendCap(inner: ILLMClient, meter: SpendMeter, getCap: () => number | undefined, { classify, cachedTypes = [], maxWaitMs = 600_000 }: SpendCapOptions = {}): ILLMClient {
  const nothingHeld: { release: () => void; pause?: () => () => void } = { release: () => {} }
  /** Throws when the call may not start; else holds room for it and returns how to give that back. */
  const admit = async (messages: ChatMessage[], o: ChatOptions | undefined, tools: ToolDefinition[] | undefined): Promise<typeof nothingHeld> => {
    if (getCap() === undefined) return nothingHeld
    const until = Date.now() + maxWaitMs
    for (;;) {
      await meter.refresh?.()
      const cap = getCap()
      if (cap === undefined) return nothingHeld
      meter.assertWithinCap(cap)
      const toolTokens = tools?.length ? Math.ceil(JSON.stringify(tools).length / 4) : 0
      const held = meter.reserve?.(cap, { inputTokens: estimateInputTokens(messages) + toolTokens, outputTokens: o?.maxTokens ?? ASSUMED_REPLY_TOKENS }, o?.model, o?.onToolExecute !== undefined)
      if (!held) return nothingHeld
      if ('release' in held) return held
      if (held.stalled) throw new SpendBusyError(cap, meter.spentUsd())
      await waitFor(held.wait, Math.max(0, until - Date.now()), o?.signal, () => new SpendBusyError(cap, meter.spentUsd()))
    }
  }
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
    // the usable parts of a report whose token counts are not numbers
    let malformed: Partial<TokenUsage> | undefined
    // a client that cannot cache the prompt ignores this
    const options: ChatOptions = {
      ...(type !== undefined && cachedTypes.includes(type) ? { cachePrompt: true } : {}),
      ...o,
      onUsage: (u) => {
        if (isAmount(u?.inputTokens) && isAmount(u?.outputTokens)) {
          reported = true
          record(withEstimatedInput(u, messages), type, o?.model)
        } else malformed = { ...u }
        o?.onUsage?.(u)
      },
    }
    const countIfSilent = (replyChars: number): void => {
      if (reported) return
      const toolTokens = tools?.length ? Math.ceil(JSON.stringify(tools).length / 4) : 0
      // a report that cannot be used counts as none: the call is counted by its size, keeping what was usable
      const usable = (v: unknown): number => (isAmount(v) ? v : 0)
      record({
        inputTokens: Math.max(estimateInputTokens(messages) + toolTokens, usable(malformed?.inputTokens)),
        outputTokens: Math.max(Math.ceil(replyChars / 4), usable(malformed?.outputTokens)),
        ...(isAmount(malformed?.costUsd) ? { costUsd: malformed.costUsd } : {}),
        estimated: true,
        unreported: true,
      }, type, o?.model)
    }
    /** A call that failed after reporting something was billed, even if the report was unusable. */
    const countIfMalformed = (): void => { if (malformed) countIfSilent(0) }
    return { options, countIfSilent, countIfMalformed }
  }
  return {
    // A client that cannot take tool definitions (the claude CLI) must still say so through the cap, or a caller would call it with tools.
    ...(inner.nativeToolCalls === false ? { nativeToolCalls: false as const } : {}),
    async *callChat(messages: ChatMessage[], options?: ChatOptions) {
      const held = await admit(messages, options, undefined)
      const call = counted(messages, options)
      let replyChars = 0
      let failed = false
      try {
        for await (const chunk of inner.callChat(messages, call.options)) {
          replyChars += chunk.length
          const resume = held.pause?.()
          try {
            yield chunk
          } finally {
            resume?.()
          }
        }
      } catch (e) {
        failed = true
        throw e
      } finally {
        // also reached when the caller stops reading early: what was streamed had been paid for
        if (!failed || replyChars > 0) call.countIfSilent(replyChars)
        else call.countIfMalformed()
        held.release()
        await settled()
      }
    },
    async callChatSync(messages: ChatMessage[], options?: ChatOptions) {
      const held = await admit(messages, options, undefined)
      const call = counted(messages, options)
      try {
        const text = await inner.callChatSync(messages, call.options)
        call.countIfSilent(text.length)
        return text
      } catch (e) {
        call.countIfMalformed()
        throw e
      } finally {
        held.release()
        await settled()
      }
    },
    async callChatStructured(messages: ChatMessage[], tools?: ToolDefinition[], options?: ChatOptions) {
      const held = await admit(messages, options, tools)
      const call = counted(messages, options, tools)
      try {
        const result = await inner.callChatStructured(messages, tools, call.options)
        call.countIfSilent(result.content.length + (result.toolCalls?.length ? JSON.stringify(result.toolCalls).length : 0))
        return result
      } catch (e) {
        call.countIfMalformed()
        throw e
      } finally {
        held.release()
        await settled()
      }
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
  // a count that is not a number would turn the ledger, and so the ceiling check, into NaN
  usage = usage && cleanUsage(usage)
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
