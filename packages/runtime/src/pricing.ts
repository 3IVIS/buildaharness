import { ANTHROPIC_DEFAULT_MODEL, defaultModelForBackend } from './model-defaults'
import type { TokenUsage } from './llm-client'

/**
 * Static, approximate per-model pricing — a fallback for every backend whose response carries
 * token counts but no dollar figure. Anthropic and OpenAI responses report tokens only; OpenRouter
 * (usage.cost) and the Claude CLI (total_cost_usd) report a real cost, which callers prefer over
 * this table. This table is NOT billing-accurate: it ignores batch pricing, long-context tiers and
 * any rate change since it was last updated — update the numbers below when published pricing changes.
 */
export interface ModelPriceUsd {
  inputPerMTok: number
  outputPerMTok: number
  /** Rate for input tokens served from the provider's prompt cache; absent = same as inputPerMTok. */
  cachedInputPerMTok?: number
  /** Rate for input tokens written to the prompt cache; absent = same as inputPerMTok. */
  cacheWritePerMTok?: number
}

const PRICING_BY_TIER = {
  opus: { inputPerMTok: 15, outputPerMTok: 75, cachedInputPerMTok: 1.5, cacheWritePerMTok: 18.75 },
  sonnet: { inputPerMTok: 3, outputPerMTok: 15, cachedInputPerMTok: 0.3, cacheWritePerMTok: 3.75 },
  haiku: { inputPerMTok: 1, outputPerMTok: 5, cachedInputPerMTok: 0.1, cacheWritePerMTok: 1.25 },
} as const satisfies Record<string, ModelPriceUsd>

/**
 * Listed ids, see priceForModel. OpenRouter ids ("openai/gpt-4o") match too.
 */
const OPENAI_PRICING: ReadonlyArray<readonly [string, ModelPriceUsd]> = [
  // developers.openai.com/api/docs/pricing, 2026-12-28 (short-context rates).
  ['gpt-6.1-terra', { inputPerMTok: 1, outputPerMTok: 5, cachedInputPerMTok: 0.05, cacheWritePerMTok: 1.25 }],
  ['gpt-6-luna', { inputPerMTok: 0.1, outputPerMTok: 0.5, cachedInputPerMTok: 0.01, cacheWritePerMTok: 0.125 }],
  ['gpt-5.6-luna', { inputPerMTok: 0.2, outputPerMTok: 1.2 }],
  ['gpt-4.1-nano', { inputPerMTok: 0.1, outputPerMTok: 0.4, cachedInputPerMTok: 0.025 }],
  ['gpt-4.1-mini', { inputPerMTok: 0.4, outputPerMTok: 1.6, cachedInputPerMTok: 0.1 }],
  ['gpt-4.1', { inputPerMTok: 2, outputPerMTok: 8, cachedInputPerMTok: 0.5 }],
  ['gpt-4o-mini', { inputPerMTok: 0.15, outputPerMTok: 0.6, cachedInputPerMTok: 0.075 }],
  ['gpt-4o', { inputPerMTok: 2.5, outputPerMTok: 10, cachedInputPerMTok: 1.25 }],
  // DeepSeek's own API, peak-hour list rates (off-peak is half); api-docs.deepseek.com/quick_start/pricing, 2026-11-22.
  // "deepseek-v4-flash" is the retired name for deepseek-flash and is billed at the Flash price.
  ['deepseek-v4-pro', { inputPerMTok: 1.32, outputPerMTok: 3.96, cachedInputPerMTok: 0.044 }],
  ['deepseek-flash', { inputPerMTok: 0.3, outputPerMTok: 1.2, cachedInputPerMTok: 0.006 }],
  ['deepseek-v4-flash', { inputPerMTok: 0.3, outputPerMTok: 1.2, cachedInputPerMTok: 0.006 }],
]

/** What may follow a listed id and still be that model: a date, `-latest`, and a router's `:variant`. */
const SAME_MODEL_SUFFIX = /^(-\d{4}-\d{2}-\d{2}|-\d{8}|-latest)?(:[a-z0-9-]+)?$/

/**
 * A Claude model is priced by its family name. Any other id must be a listed one (after a `vendor/` prefix), followed at most by
 * a date or variant suffix: a longer name is another model with another price, and falls to the highest price instead.
 */
function priceForModel(model: string): ModelPriceUsd | undefined {
  const lower = model.toLowerCase()
  if (lower.includes('opus')) return PRICING_BY_TIER.opus
  if (lower.includes('sonnet')) return PRICING_BY_TIER.sonnet
  if (lower.includes('haiku')) return PRICING_BY_TIER.haiku
  const id = lower.slice(lower.lastIndexOf('/') + 1)
  return OPENAI_PRICING.find(([key]) => id.startsWith(key) && SAME_MODEL_SUFFIX.test(id.slice(key.length)))?.[1]
}

/**
 * Returns undefined (rather than a misleading number) when the model is unset or not a recognized one — callers must not silently treat "no estimate" as "free".
 * `cachedInputTokens` follows OpenAI's convention (a subset of inputTokens, billed at the cached rate); it is ignored for models with no cached rate.
 */
export function estimateCostUsd(model: string | undefined, usage: { inputTokens: number; outputTokens: number; cachedInputTokens?: number; cacheWriteTokens?: number }): number | undefined {
  if (!model) return undefined
  const price = priceForModel(model)
  if (!price) return undefined
  const cached = price.cachedInputPerMTok !== undefined ? Math.min(usage.cachedInputTokens ?? 0, usage.inputTokens) : 0
  const written = price.cacheWritePerMTok !== undefined ? Math.min(usage.cacheWriteTokens ?? 0, usage.inputTokens - cached) : 0
  const uncached = usage.inputTokens - cached - written
  return (uncached / 1_000_000) * price.inputPerMTok + (written / 1_000_000) * (price.cacheWritePerMTok ?? 0) + (cached / 1_000_000) * (price.cachedInputPerMTok ?? 0) + (usage.outputTokens / 1_000_000) * price.outputPerMTok
}

/** Which backend and model a surface runs, for pricing calls that report tokens only. */
export interface ModelPricing {
  backend?: string
  model?: string
}

/**
 * Adds a static-table cost estimate to a turn's usage. claude-cli (total_cost_usd) and openrouter
 * (usage.cost) report a real dollar cost, and a real `costUsd` is never overwritten; every other
 * case (proxy, anthropic, openai: token counts only) gets an approximate estimate, see model-pricing.ts.
 * The model is `model`, else the backend's own default, else the Anthropic default. One function for the
 * CLI's /cost, the apps' cost line and the spend cap, so they cannot disagree.
 */
export function withCostEstimate(usage: TokenUsage, { backend, model }: ModelPricing): TokenUsage {
  if (backend === 'claude-cli' || usage.costUsd !== undefined) return usage
  const priced = model || (backend ? defaultModelForBackend(backend) : undefined) || ANTHROPIC_DEFAULT_MODEL
  const estimated = estimateCostUsd(priced, usage)
  return estimated !== undefined ? { ...usage, costUsd: estimated } : usage
}

/**
 * What these tokens would cost at the highest price in the table. Used for a model with no known price: its calls are counted at this rate
 * instead of $0, so a spending cap trips early at worst and never late. (Choice recorded 2026-12-02: the alternative, stopping at once, cannot
 * be done for the first call, because whether a price is known is only learnt from a call; counting conservatively needs no such knowledge.)
 */
export function upperBoundCostUsd(usage: { inputTokens: number; outputTokens: number; cachedInputTokens?: number; cacheWriteTokens?: number }): number {
  const prices: ModelPriceUsd[] = [...Object.values(PRICING_BY_TIER), ...OPENAI_PRICING.map(([, p]) => p)]
  const cost = (price: ModelPriceUsd): number => {
    const cached = price.cachedInputPerMTok !== undefined ? Math.min(usage.cachedInputTokens ?? 0, usage.inputTokens) : 0
    const written = price.cacheWritePerMTok !== undefined ? Math.min(usage.cacheWriteTokens ?? 0, usage.inputTokens - cached) : 0
    const uncached = usage.inputTokens - cached - written
    return (uncached / 1_000_000) * price.inputPerMTok + (written / 1_000_000) * (price.cacheWritePerMTok ?? 0) + (cached / 1_000_000) * (price.cachedInputPerMTok ?? 0) + (usage.outputTokens / 1_000_000) * price.outputPerMTok
  }
  return Math.max(...prices.map(cost))
}

/**
 * The dollars one call counts against a cap: what the backend reported, else the price table for the call's own model,
 * else for the surface's default model, else (no price known for either) the highest known price, so a model missing from the
 * table cannot spend past a cap for free. The claude CLI is exempt: its cost is what it reports, and a subscription session has none.
 * So is a local server, which costs nothing per call.
 */
export function costOfUsage(usage: TokenUsage, pricing: ModelPricing, model?: string): number {
  // a server of the person's own charges nothing per call
  if (pricing.backend === 'local') return usage.costUsd ?? 0
  const known = withCostEstimate(usage, { ...pricing, model: model || pricing.model }).costUsd ?? withCostEstimate(usage, pricing).costUsd
  if (known !== undefined) return known
  return pricing.backend === 'claude-cli' ? 0 : upperBoundCostUsd(usage)
}
