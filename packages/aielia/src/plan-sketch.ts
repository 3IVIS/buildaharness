import type { ILLMClient, TokenUsage } from '@buildaharness/runtime'
import { sketchPlan as sketchPlanPart, type PlanSketchResult } from '@buildaharness/runtime'

export type { PlanSketchResult }

/**
 * P9 of the internal plan — the lightweight plan-sketch delegate's one bounded LLM call (shared `plans` part): a single
 * plain-text reply the caller shows in the chat, nothing staged (INV-35). Any thrown error, or an empty reply, returns null.
 */
export async function sketchPlan(
  llmClient: ILLMClient,
  request: string,
  groundingContext: string | undefined,
  model: string | undefined,
  onUsage: ((usage: TokenUsage) => void) | undefined,
): Promise<PlanSketchResult | null> {
  return sketchPlanPart(llmClient, request, groundingContext, model, onUsage)
}
