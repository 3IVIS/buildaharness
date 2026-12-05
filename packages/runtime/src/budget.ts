// Budgets as a runtime service: model calls, tokens and time, per node and per run, counted on the harness `Budget`.
// A meter may have a parent (a node's meter under the run's): everything charged to a meter is charged up the chain,
// and a limit anywhere on the chain stops it.
import { Budget, type BudgetData } from '@buildaharness/harness'
import { FlowExecutionError } from './errors'
import type { ChatOptions, ILLMClient, TokenUsage } from './llm-client'
import { costOfUsage, type ModelPricing } from './pricing'

export interface BudgetLimits {
  /** Model calls. A hedged call (see hedging.ts) is one call, whatever it sends. */
  modelCalls?: number
  /** Input plus output tokens, where the backend reports them; no further call is made once reached. */
  tokens?: number
  /** Dollars, as the backend reports them or as priced from the table; no further call is made once reached. */
  costUsd?: number
  /** Active time: from the first use of the meter, not counting pauses. */
  timeMs?: number
}

export type BudgetDimension = keyof BudgetLimits

const WHAT: Record<BudgetDimension, (limit: number) => string> = {
  modelCalls: (limit) => `budget of ${limit} model call(s) is used up`,
  tokens: (limit) => `budget of ${limit} tokens is used up`,
  costUsd: (limit) => `budget of $${limit} is used up`,
  timeMs: (limit) => `budget of ${limit} ms is used up`,
}

export class BudgetExceededError extends FlowExecutionError {
  constructor(
    readonly scope: string,
    readonly dimension: BudgetDimension,
    readonly limit: number,
  ) {
    super({ nodeId: scope, message: `${scope}: its ${WHAT[dimension](limit)}` })
    this.name = 'BudgetExceededError'
  }
}

/** One model call as the meters saw it. The token fields stay at 0 when the backend reports no usage. */
export interface ModelCallRecord {
  /** The model the call asked for, else the one the meter's pricing names; absent when neither says. */
  model?: string
  inputTokens: number
  outputTokens: number
  cachedInputTokens?: number
  costUsd?: number
}

export interface BudgetMeterOptions {
  /** Named in errors: `run`, `node "triage"`, `triage@2`. */
  scope: string
  limits?: BudgetLimits
  parent?: BudgetMeter
  /** What was already spent, as `toJSON` gave it, so a resumed run goes on from there. */
  used?: Partial<BudgetData>
  clock?: () => number
  /** Prices calls that report tokens only; a child without its own uses its parent's. */
  pricing?: ModelPricing
  /** The error to throw when one of this meter's own limits is reached. */
  error?: (dimension: BudgetDimension, limit: number) => Error
  /** Told of every call charged here, including those charged by a child. The record fills in as usage arrives. */
  onCall?: (record: ModelCallRecord) => void
}

const MAX_TIMER_MS = 2 ** 31 - 1

export class BudgetMeter {
  readonly scope: string
  readonly parent?: BudgetMeter
  private budget: Budget
  private readonly pricing: ModelPricing
  private readonly clock: () => number
  private readonly makeError: (dimension: BudgetDimension, limit: number) => Error
  private readonly onCall?: (record: ModelCallRecord) => void
  private startedAt: number | undefined
  private pausedAt: number | undefined
  private pauses = 0
  private pausedMs = 0

  constructor({ scope, limits = {}, parent, used, clock = Date.now, pricing, error, onCall }: BudgetMeterOptions) {
    this.scope = scope
    this.parent = parent
    this.pricing = pricing ?? parent?.pricing ?? {}
    this.clock = clock
    this.makeError = error ?? ((dimension, limit) => new BudgetExceededError(scope, dimension, limit))
    this.onCall = onCall
    this.budget = new Budget({
      callsUsed: used?.callsUsed,
      tokensUsed: used?.tokensUsed,
      timeUsed: used?.timeUsed,
      costUsed: used?.costUsed,
      maxCalls: limits.modelCalls,
      maxTokens: limits.tokens,
      maxTime: limits.timeMs,
      maxCost: limits.costUsd,
    })
  }

  /** Takes over what an earlier run of the same work had spent; the limits stay this meter's. The larger figure wins. */
  restore(used: BudgetData): void {
    const now = this.budget.toJSON()
    this.budget = new Budget({
      ...now,
      callsUsed: Math.max(now.callsUsed, used.callsUsed),
      tokensUsed: Math.max(now.tokensUsed ?? 0, used.tokensUsed ?? 0),
      timeUsed: Math.max(now.timeUsed, used.timeUsed),
      costUsed: Math.max(now.costUsed, used.costUsed),
    })
  }

  /** This meter and every one above it. */
  chain(): BudgetMeter[] {
    return this.parent ? [this, ...this.parent.chain()] : [this]
  }

  /** Starts the clock here and above, if it is not already running. */
  start(): void {
    for (const meter of this.chain()) meter.startedAt ??= meter.clock()
  }

  /** Stops the clock here and above, e.g. while a person is deciding. Pauses nest. */
  pause(): void {
    for (const meter of this.chain()) {
      if (meter.pauses++ === 0) meter.pausedAt = meter.clock()
    }
  }

  resume(): void {
    for (const meter of this.chain()) {
      if (meter.pauses === 0 || --meter.pauses > 0) continue
      // time paused before the clock ever started is not time to give back
      if (meter.startedAt !== undefined) meter.pausedMs += meter.clock() - Math.max(meter.pausedAt!, meter.startedAt)
    }
  }

  /** Active milliseconds, including what earlier runs of a resumed meter had already used. */
  private elapsed(): number {
    if (this.startedAt === undefined) return this.budget.timeUsed
    const until = this.pauses > 0 ? Math.max(this.pausedAt!, this.startedAt) : this.clock()
    return this.budget.timeUsed + (until - this.startedAt - this.pausedMs)
  }

  /** The error for a limit of this meter that is reached, if any. */
  private reached(): Error | undefined {
    if (this.budget.remaining('calls') <= 0) return this.makeError('modelCalls', this.budget.maxCalls)
    if (this.budget.remaining('tokens') <= 0) return this.makeError('tokens', this.budget.maxTokens)
    if (this.budget.remaining('cost') <= 0) return this.makeError('costUsd', this.budget.maxCost)
    if (this.elapsed() >= this.budget.maxTime) return this.makeError('timeMs', this.budget.maxTime)
    return undefined
  }

  /** Throws when a limit anywhere on the chain is reached. */
  assertWithin(): void {
    for (const meter of this.chain()) {
      const error = meter.reached()
      if (error) throw error
    }
  }

  /** Counts a model call before it is made, or throws and counts nothing. */
  startCall(model?: string): ModelCallRecord {
    this.start()
    this.assertWithin()
    const asked = model ?? this.pricing.model
    const record: ModelCallRecord = { ...(asked ? { model: asked } : {}), inputTokens: 0, outputTokens: 0 }
    for (const meter of this.chain()) {
      meter.budget = meter.budget.consume({ calls: 1 })
      meter.onCall?.(record)
    }
    return record
  }

  /** Adds what a backend reported for a call started with `startCall`. */
  addUsage(record: ModelCallRecord, usage: TokenUsage): void {
    record.inputTokens += usage.inputTokens
    record.outputTokens += usage.outputTokens
    if (usage.cachedInputTokens !== undefined) record.cachedInputTokens = (record.cachedInputTokens ?? 0) + usage.cachedInputTokens
    const cost = costOfUsage(usage, this.pricing, record.model)
    record.costUsd = (record.costUsd ?? 0) + cost
    for (const meter of this.chain()) meter.budget = meter.budget.consume({ tokens: usage.inputTokens + usage.outputTokens, cost })
  }

  /** The least time left on the chain; Infinity when no meter limits time. */
  timeLeft(): number {
    return Math.max(0, Math.min(...this.chain().map((meter) => meter.budget.maxTime - meter.elapsed())))
  }

  /** Calls `expired` once the time limit of any meter on the chain is reached. Returns the way to stop watching. */
  watchTime(expired: (error: Error) => void): () => void {
    let timer: ReturnType<typeof setTimeout> | undefined
    const check = (): void => {
      const left = this.timeLeft()
      if (left === Infinity) return
      const over = this.chain().find((meter) => meter.elapsed() >= meter.budget.maxTime)
      if (over) return expired(over.makeError('timeMs', over.budget.maxTime))
      // a paused meter does not move, so it is looked at again rather than counted down
      timer = setTimeout(check, Math.min(MAX_TIMER_MS, Math.max(left, this.pauses > 0 ? 100 : 1)))
    }
    check()
    return () => clearTimeout(timer)
  }

  /** What is spent and what the limits are, for a checkpoint. */
  toJSON(): BudgetData {
    return this.budget.consume({ time: this.elapsed() - this.budget.timeUsed }).toJSON()
  }
}

const METERED = new WeakMap<ILLMClient, { base: ILLMClient; meter: BudgetMeter }>()

/**
 * A client that charges every call and its reported usage to `meter`, and starts no call once a limit is reached.
 * Wrapping an already metered client under a meter that descends from its own replaces the wrapper, so nothing is
 * charged twice (a flow inside a flow).
 */
export function meteredModel(model: ILLMClient, meter: BudgetMeter, { signal }: { signal?: AbortSignal } = {}): ILLMClient {
  const wrapped = METERED.get(model)
  const base = wrapped && meter.chain().includes(wrapped.meter) ? wrapped.base : model
  const take = (options: ChatOptions = {}): ChatOptions => {
    const record = meter.startCall(options.model)
    return {
      ...options,
      ...(signal && !options.signal ? { signal } : {}),
      onUsage: (usage) => {
        meter.addUsage(record, usage)
        options.onUsage?.(usage)
      },
    }
  }
  const client: ILLMClient = {
    // a client that cannot return tool calls must still say so through the wrapper
    ...(base.nativeToolCalls !== undefined ? { nativeToolCalls: base.nativeToolCalls } : {}),
    callChat: (messages, options) => base.callChat(messages, take(options)),
    callChatSync: async (messages, options) => base.callChatSync(messages, take(options)),
    callChatStructured: async (messages, tools, options) => base.callChatStructured(messages, tools, take(options)),
  }
  METERED.set(client, { base, meter })
  return client
}
