// A model client for `bah measure` over a provider's API, with the person's own key read from the environment (never printed, never
// written anywhere), and a spending limit that is checked before every call. The cost of a call is the one the provider reports or,
// failing that, an estimate from the model's published price; a model with no known price is refused, because a limit that cannot be
// counted is not a limit.
import { createModelClient, defaultModelForBackend, estimateCostUsd, type ChatMessage, type ChatOptions, type ILLMClient, type ModelBackend, type TokenUsage } from '@buildaharness/runtime'

export const PROVIDER_BACKENDS = ['anthropic', 'openai', 'openrouter', 'deepseek'] as const
export type ProviderBackend = (typeof PROVIDER_BACKENDS)[number]

export const KEY_VARIABLE: Record<ProviderBackend, string> = {
  anthropic: 'ANTHROPIC_API_KEY',
  openai: 'OPENAI_API_KEY',
  openrouter: 'OPENROUTER_API_KEY',
  deepseek: 'DEEPSEEK_API_KEY',
}

export interface CostTrackingClient extends ILLMClient {
  readonly totalCostUsd: number
  readonly calls: number
}

/** Wraps a client so each call's cost is added up and no call starts once the limit is reached. */
export function trackCost(inner: ILLMClient, options: { model: string; maxCostUsd?: number }): CostTrackingClient {
  let total = 0
  let calls = 0
  const wrap = (o?: ChatOptions): ChatOptions => {
    if (options.maxCostUsd !== undefined && total >= options.maxCostUsd) throw new Error(`the cost limit of $${options.maxCostUsd} is reached (spent $${total.toFixed(4)})`)
    calls++
    return {
      ...o,
      model: o?.model ?? options.model,
      onUsage: (usage: TokenUsage) => {
        total += usage.costUsd ?? estimateCostUsd(o?.model ?? options.model, usage) ?? 0
        o?.onUsage?.(usage)
      },
    }
  }
  return {
    nativeToolCalls: inner.nativeToolCalls,
    get totalCostUsd() {
      return total
    },
    get calls() {
      return calls
    },
    async *callChat(messages: ChatMessage[], o?: ChatOptions) {
      yield* inner.callChat(messages, wrap(o))
    },
    callChatSync: async (messages: ChatMessage[], o?: ChatOptions) => inner.callChatSync(messages, wrap(o)),
    callChatStructured: async (messages, tools, o) => inner.callChatStructured(messages, tools, wrap(o)),
  }
}

export type ProviderClient = { ok: true; client: CostTrackingClient; model: string } | { ok: false; message: string }

export function createProviderClient(backend: ProviderBackend, options: { env?: Record<string, string | undefined>; model?: string; maxCostUsd?: number; fetchImpl?: typeof fetch } = {}): ProviderClient {
  const env = options.env ?? process.env
  const variable = KEY_VARIABLE[backend]
  const key = env[variable]
  if (!key) return { ok: false, message: `${variable} is not set. Set it in your environment for this command (its value is never shown or written), or use the claude command instead.` }
  const model = options.model ?? defaultModelForBackend(backend as ModelBackend)
  if (!model) return { ok: false, message: `there is no default model for ${backend}; choose one with --model.` }
  if (estimateCostUsd(model, { inputTokens: 1000, outputTokens: 1000 }) === undefined) {
    return { ok: false, message: `the price of the model "${model}" is not known, so the cost limit could not be counted. Choose a model with a known price (--model).` }
  }
  const inner = createModelClient({ backend, apiKey: key, proxyUrl: '', authToken: '' }, { ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}), claudeCli: () => undefined })
  return { ok: true, client: trackCost(inner, { model, ...(options.maxCostUsd !== undefined ? { maxCostUsd: options.maxCostUsd } : {}) }), model }
}
