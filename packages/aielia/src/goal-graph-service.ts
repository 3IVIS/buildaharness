import { classifyThreadVisibility as sharedClassify, goalGraphView, type GoalGraphView as SharedGraphView, type GoalTaskSummary as SharedTaskSummary, type GoalThreadView as SharedThreadView, type GoalThreadVisibility as SharedVisibility, type MemoryAdapter } from '@buildaharness/runtime'
import { loadGoalGraphRecord, type GoalGraphFsPersistence, type GoalThread } from './goal-graph-store.js'

// Phase 7 of plans/hierarchical_goal_tree_and_steering_plan.html — the shared query layer (R5,
// "Visibility") both the CLI's `/goals` and chat-ui's GoalsPanel read through, analogous to
// AssistantSession.searchTranscript: a pure, non-destructive read over whatever Phases 4-5 already
// populate in the persisted GoalGraphRecord. Nothing here writes state.

export type GoalThreadVisibility = SharedVisibility
export type GoalTaskSummary = SharedTaskSummary
export type GoalThreadView = SharedThreadView
export type GoalGraphState = SharedGraphView

/** R5's four visibility buckets (shared part `goal_tree`): suggested-not-committed, done, freshly computed, carried over. */
export function classifyThreadVisibility(thread: GoalThread): GoalThreadVisibility {
  return sharedClassify(thread)
}

/**
 * R5's review-surface entry point: every known GoalThread for `sessionId`, each tagged with its
 * visibility bucket, plus the current focus pointer. Returns the empty state (never throws, never
 * mints a record) when no goal graph exists yet for this session — same "nothing to show" shape as
 * `getPlanState`'s `null`, just pre-shaped into an empty list instead, since a review surface wants
 * something iterable, not a null check.
 */
export async function getGoalGraphState(memory: MemoryAdapter, sessionId: string, fsPersistence?: GoalGraphFsPersistence): Promise<GoalGraphState> {
  return goalGraphView(await loadGoalGraphRecord(memory, sessionId, fsPersistence))
}
