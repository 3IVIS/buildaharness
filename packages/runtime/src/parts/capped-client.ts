import type { ChatMessage, ChatOptions, ILLMClient, ToolDefinition } from '../llm-client'
import { withCostEstimate, type ModelPricing } from '../pricing'
import { createSpendMeter, SpendCapReachedError, withSpendCap, type CountedUsage, type SpendMeter, type SpendStoreKeys } from '../spend'
import type { TextModel, TextModelOptions } from './ask-model'
import type { SettingsStore } from './settings-store'

/**
 * A model client with a spending cap in dollars and a record of what each type of call cost. The counting and the cap are
 * `../spend`'s; this adds call types named by the caller, and a stated rule for a model with no known price.
 */

export interface CallType {
  id: string
  label: string
  /** The start of that step's system prompt, for a call the caller cannot name. */
  marker: string
}

/** The type whose marker opens the system prompt, or undefined. For calls that reach the client without a name. */
export function callTypeByOpening(messages: readonly { role: string; content: string }[], types: readonly CallType[]): CallType | undefined {
  const text = messages.find((m) => m.role === 'system')?.content ?? ''
  return types.find((t) => t.marker !== '' && text.startsWith(t.marker))
}

/** A symbol, so the name travels through wrappers that spread the options and never reaches a request body. */
const CALL_TYPE = Symbol('buildaharness.callType')
type NamedOptions = ChatOptions & { [CALL_TYPE]?: string }

/**
 * Names every call made through the returned client. A capped client further in records the call under that name; any
 * other client ignores it. A name already on a call is kept.
 */
export function withCallType(client: ILLMClient, callType: string): ILLMClient {
  const named = (options?: ChatOptions): NamedOptions => ({ ...options, [CALL_TYPE]: (options as NamedOptions | undefined)?.[CALL_TYPE] ?? callType })
  return {
    ...(client.nativeToolCalls === false ? { nativeToolCalls: false as const } : {}),
    callChat: (messages, options) => client.callChat(messages, named(options)),
    callChatSync: (messages, options) => client.callChatSync(messages, named(options)),
    callChatStructured: (messages, tools, options) => client.callChatStructured(messages, tools, named(options)),
  }
}

/**
 * What to do about a model with no known price (the backend reports no cost and the price table has neither the call's
 * model nor the app's default one). Its calls count as $0, so a dollar cap would never trip.
 * `refuse` (default): while a cap is set, no further call to that model starts. `allow`: calls go on.
 */
export type UnpricedPolicy = 'refuse' | 'allow'

/** The cap cannot be enforced for this model. A SpendCapReachedError, so whatever handles a reached cap handles this. */
export class UnpricedModelError extends SpendCapReachedError {
  constructor(readonly model: string, capUsd: number, spentUsd: number) {
    super(capUsd, spentUsd)
    this.name = 'UnpricedModelError'
    this.message = `No price is known for ${model ? `the model "${model}"` : 'this model'}, so the spending cap of $${capUsd.toFixed(2)} cannot be enforced. Choose a model with a known price, or remove the cap in Settings.`
  }
}

export interface CapMeter extends SpendMeter {
  /** Throws SpendCapReachedError when the cap is reached, UnpricedModelError under `refuse`. `model` defaults to the app's. */
  assertWithinCap(capUsd: number | undefined, model?: string): void
  /** Models that have made a call with no known price since the meter was made or reset ('' = the model was not named). */
  unpricedModels(): string[]
}

export interface CapMeterOptions {
  /** The two store keys the totals are kept under. */
  keys?: SpendStoreKeys
  unpriced?: UnpricedPolicy
}

/**
 * The running total, kept in `store`. Whether a model is priced is learnt from its calls (a backend may report a cost
 * the table does not have), so under `refuse` the first call to an unpriced model goes through and the next does not.
 * That knowledge is not saved: a new meter allows one such call again. The claude CLI is exempt: its cost is what it
 * reports, and a subscription session has none.
 */
export async function createCapMeter(store: SettingsStore, pricing: ModelPricing, { keys, unpriced = 'refuse' }: CapMeterOptions = {}): Promise<CapMeter> {
  const base = await createSpendMeter(store, pricing, keys)
  const unknown = new Set<string>()
  const nameOf = (model?: string): string => model || pricing.model || ''
  return {
    ...base,
    record(usage, callType, model) {
      // A call that reported nothing says nothing about the model's price; it is counted at the highest one, which keeps the cap safe.
      const priced = (usage as CountedUsage).unreported || pricing.backend === 'claude-cli' || pricing.backend === 'local'
        || (withCostEstimate(usage, { ...pricing, model: model || pricing.model }).costUsd ?? withCostEstimate(usage, pricing).costUsd) !== undefined
      if (!priced) unknown.add(nameOf(model))
      return base.record(usage, callType, model)
    },
    assertWithinCap(capUsd, model) {
      base.assertWithinCap(capUsd)
      if (unpriced === 'refuse' && capUsd !== undefined && unknown.has(nameOf(model))) throw new UnpricedModelError(nameOf(model), capUsd, base.spentUsd())
    },
    unpricedModels: () => [...unknown],
    reset() {
      unknown.clear()
      base.reset()
    },
  }
}

export interface CappedClientOptions {
  /** The cap in dollars, read at each call; undefined = no cap. */
  getCapUsd: () => number | undefined
  /** Type of a call that carries no name (see withCallType, callTypeByOpening). Undefined = counted in the total only. */
  classify?: (messages: readonly ChatMessage[]) => string | undefined
  /** Types whose conversation is sent again at each step, so the provider is asked to cache it. */
  cachedTypes?: readonly string[]
}

/** Every call is counted by type, and none starts once the cap is reached. */
export function createCappedClient(inner: ILLMClient, meter: SpendMeter, { getCapUsd, classify, cachedTypes }: CappedClientOptions): ILLMClient {
  /** The runtime's capped client for this one call: its type is fixed, and the cap is checked for its model. */
  const one = (messages: ChatMessage[], options?: ChatOptions): { client: ILLMClient; options: ChatOptions | undefined } => {
    const { [CALL_TYPE]: named, ...rest } = (options ?? {}) as NamedOptions
    const type = named ?? classify?.(messages)
    const view: SpendMeter = {
      ...meter,
      record: (usage, callType, model) => meter.record(usage, callType, model),
      assertWithinCap: () => (meter as CapMeter).assertWithinCap(getCapUsd(), rest.model),
    }
    return {
      client: withSpendCap(inner, view, getCapUsd, { ...(type !== undefined ? { classify: () => type } : {}), cachedTypes }),
      options: options ? rest : undefined,
    }
  }
  return {
    // A client that cannot take tool definitions must still say so through the cap.
    ...(inner.nativeToolCalls === false ? { nativeToolCalls: false as const } : {}),
    async *callChat(messages: ChatMessage[], options?: ChatOptions) {
      const call = one(messages, options)
      yield* call.client.callChat(messages, call.options)
    },
    async callChatSync(messages: ChatMessage[], options?: ChatOptions) {
      const call = one(messages, options)
      return call.client.callChatSync(messages, call.options)
    },
    async callChatStructured(messages: ChatMessage[], tools?: ToolDefinition[], options?: ChatOptions) {
      const call = one(messages, options)
      return call.client.callChatStructured(messages, tools, call.options)
    },
  }
}

/**
 * A client as the plain `(system, user, options?) => text` function, for modules that must not hold a client. `defaults` apply to
 * every call; the options of a call win over them. Only what is given is passed on.
 */
export function textModelOf(client: ILLMClient, defaults: TextModelOptions = {}): TextModel {
  return (system, user, options) => {
    const { maxTokens, temperature, signal } = { ...defaults, ...options }
    const chat: ChatOptions = {
      ...(maxTokens !== undefined ? { maxTokens } : {}),
      ...(temperature !== undefined ? { temperature } : {}),
      ...(signal ? { signal } : {}),
    }
    return client.callChatSync([{ role: 'system', content: system }, { role: 'user', content: user }], Object.keys(chat).length ? chat : undefined)
  }
}
