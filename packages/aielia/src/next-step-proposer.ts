import type { ILLMClient, TokenUsage } from '@buildaharness/runtime'
import { proposeGoalNextSteps, proposeTurnNextSteps as coreProposeTurnNextSteps, classifySuggestionPromotion, suggestionLanguage } from '@buildaharness/runtime'
import type { SuggestionConfidence, SuggestionPromotion, NextStepSuggestion, SuggestedNextStepNode } from '@buildaharness/runtime'
import type { GoalThread } from './goal-graph-store.js'
import type { GoalGraphSuggestMode } from './goal-graph-suggest-flag.js'
import type { NextStepContext } from './next-step-context.js'

// Phase 6 of plans/hierarchical_goal_tree_and_steering_plan.html: Tier 1.5's "next-step proposer" (R7). The proposer, its prompt,
// the confidence rubric, the promotion policy and the turn-end options are the shared part
// (`packages/runtime/src/parts/goal-next-step.ts`, part `goal_tree`). What stays here is the app's: the `GoalThread` type it
// reads and the `goalGraphSuggestMode` flag, which gates both entry points independently of `goalGraphMode` (Q8): with it off no
// call is made (INV-43: a flag-off session sees zero behaviour change).

export type { SuggestionConfidence, SuggestionPromotion, NextStepSuggestion, SuggestedNextStepNode }
export { classifySuggestionPromotion, suggestionLanguage }

export async function proposeNextSteps(
  thread: GoalThread,
  llmClient: ILLMClient,
  suggestMode: GoalGraphSuggestMode,
  model?: string,
  onUsage?: (usage: TokenUsage) => void,
  bigPicture?: NextStepContext,
): Promise<SuggestedNextStepNode[]> {
  return proposeGoalNextSteps(thread, llmClient, suggestMode === 'enabled', model, onUsage, bigPicture)
}

export async function proposeTurnNextSteps(
  turn: { userMessage: string; reply: string },
  llmClient: ILLMClient,
  suggestMode: GoalGraphSuggestMode,
  model?: string,
  onUsage?: (usage: TokenUsage) => void,
  bigPicture?: NextStepContext,
): Promise<NextStepSuggestion[]> {
  return coreProposeTurnNextSteps(turn, llmClient, suggestMode === 'enabled', model, onUsage, bigPicture)
}
