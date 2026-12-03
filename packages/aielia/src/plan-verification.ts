import type { ILLMClient, TokenUsage } from '@buildaharness/runtime'
import { validatePlanTaskGraph as validateGraph, verifyPlanDraft as verifyDraft, type PlanVerificationOutcome } from '@buildaharness/runtime'
import type { PlanTaskRecord } from './plan-store.js'

/**
 * P6 of the internal plan — runs between drafting and staging for approval: the dependency-graph check (duplicate ids, unknown
 * `depends_on`, cycles; no model call), then one bounded adversarial-completeness call whose failure only means no `reviewNotes`.
 * The logic is the shared `plans` part's; these are this app's names over its task record.
 */
export type { PlanVerificationOutcome }

export function validatePlanTaskGraph(tasks: PlanTaskRecord[]): string[] {
  return validateGraph(tasks)
}

export async function verifyPlanDraft(
  llmClient: ILLMClient,
  tasks: PlanTaskRecord[],
  successCriteria: string,
  rationale: string,
  model?: string,
  onUsage?: (usage: TokenUsage) => void,
): Promise<PlanVerificationOutcome> {
  return verifyDraft(llmClient, tasks, successCriteria, rationale, model, onUsage)
}
