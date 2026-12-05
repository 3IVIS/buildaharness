import type { ILLMClient, TokenUsage } from '@buildaharness/runtime'
import type { DecomposedTaskSpec } from './decomposition-classifier.js'
import type { PlanTemplate } from './plan-templates/index.js'
import { personalisePlanTemplate } from '@buildaharness/runtime'

export interface Plan {
  templateName: string
  successCriteria: string
  tasks: DecomposedTaskSpec[]
  /**
   * Why this approach, not just what the success criteria are — optional for now since neither
   * buildPlanFromTemplate's template-personalization call nor any other current producer of a
   * Plan asks the LLM for one; plan-store.ts's createPlanRecord defaults it to '' when absent.
   * A future from-scratch drafting path (plan mode's P3) is expected to populate it.
   */
  rationale?: string
}

/**
 * Spends one real LLM call personalizing `template`'s task skeleton to `message` (shared `plans` part) — only called once
 * classifyTurnIntent has already named a matchedPlanTemplate. Fewer than 2 usable tasks, or any failure, returns null, meaning
 * "fall back to the caller's own ad hoc decomposition". Each task's `riskLevel` comes from the template's own curated
 * `risk_level` by id (LOW for an id the model invented), not from the model.
 */
export async function buildPlanFromTemplate(
  llmClient: ILLMClient,
  message: string,
  template: PlanTemplate,
  model?: string,
  onUsage?: (usage: TokenUsage) => void,
): Promise<Plan | null> {
  return personalisePlanTemplate(llmClient, message, template, model, onUsage)
}
