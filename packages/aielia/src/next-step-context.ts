import { summarizeNextStepConversation, summarizeNextStepGoals, summarizeNextStepSources, buildNextStepContext } from '@buildaharness/runtime'
import type { NextStepConversationTurn, NextStepGoalOverview, NextStepContext } from '@buildaharness/runtime'

// The "bigger picture" both next-step proposers (next-step-proposer.ts) are given beyond the one request/reply or single
// finished thread they are asked about: what was discussed earlier in the session, which steps were taken, and every other
// goal the session is tracking. Pure and bounded. The summaries are the shared part (`packages/runtime/src/parts/goal-next-step.ts`,
// part `goal_tree`); they read the app's `GoalGraphRecord` and `AssistantSource` structurally, so this file only keeps the names
// the rest of the app imports.

export type { NextStepConversationTurn, NextStepGoalOverview, NextStepContext }
export { buildNextStepContext }
export const summarizeConversation = summarizeNextStepConversation
export const summarizeGoalGraph = summarizeNextStepGoals
export const summarizeSteps = summarizeNextStepSources
