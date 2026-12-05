import type { ILLMClient, TokenUsage } from '@buildaharness/runtime'
import { matchGoalIdentity as sharedMatch, type GoalCandidate, type GoalIdentityMatchResult } from '@buildaharness/runtime'

// Phase 2 of plans/hierarchical_goal_tree_and_steering_plan.html. The matcher (one bounded structured-LLM call; a failed call, an
// unreadable answer, an unknown id and an ambiguous answer all mean "no match") is the shared part `goal_tree`
// (packages/runtime/src/parts/goal-tree.ts); its default prompt is the one this app always used.

export type { GoalCandidate, GoalIdentityMatchResult }

export async function matchGoalIdentity(
  message: string,
  candidates: GoalCandidate[],
  llmClient: ILLMClient,
  model?: string,
  onUsage?: (usage: TokenUsage) => void,
): Promise<GoalIdentityMatchResult> {
  return sharedMatch(message, candidates, llmClient, model, onUsage)
}
