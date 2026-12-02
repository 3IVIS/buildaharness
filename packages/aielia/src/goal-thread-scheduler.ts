import { selectActiveThread as sharedSelect, forceActivateThread as sharedForce, focusThread as sharedFocus, startThread as sharedStart, syncThreadFromTaskGraph as sharedSync } from '@buildaharness/runtime'
import type { GoalGraphRecord, GoalThread } from './goal-graph-store.js'
import { newGoalThread } from './goal-graph-store.js'

/**
 * Phase 5 of plans/hierarchical_goal_tree_and_steering_plan.html — the Scheduler: the sole writer
 * of `GoalGraphRecord.activeThreadId` (INV-39), enforcing single-focus v1 (INV-38 — at most one
 * `ACTIVE` thread at a time) and READY-only selection that excludes anything mid-Tier-2-drafting
 * (INV-40, via `readyThreads()`'s own `status`+`mode` filter).
 *
 * Per the plan's resolved "ACTIVE-pointer write authority" decision, IMMEDIATE and DEFERRED
 * steering both call this *same* selection function with the *same* exclusion rules — the only
 * difference is *when* a caller invokes it: `goal-graph-reconcile.ts`'s NEW_GOAL branch calls it
 * synchronously, this same iteration, for IMMEDIATE; DEFERRED leaves it for the next natural pass
 * (today, `assistant.ts`'s own per-turn call at turn-dispatch, gated on `options.steeringChannel`
 * being present — the natural turn-scoped analog of "off a control_state BLOCKED trigger", since
 * TaskGraph loading/swapping is itself a turn-scoped operation, not a mid-iteration one).
 *
 * The selection logic is the shared part `goal_tree` (packages/runtime/src/parts/goal-tree.ts); this file gives it this app's
 * thread record.
 */

export interface SchedulerSelectionResult {
  record: GoalGraphRecord
  activeThreadId: string | null
  switched: boolean
}

/** One selection pass: a thread that has focus keeps it; with none, the READY thread waiting longest gets it (FIFO by `createdAt`). */
export function selectActiveThread(record: GoalGraphRecord): SchedulerSelectionResult {
  return sharedSelect(record)
}

/** IMMEDIATE steering's synchronous hook: `threadId` becomes ACTIVE now if eligible, else the ordinary selection runs. */
export function forceActivateThread(record: GoalGraphRecord, threadId: string): SchedulerSelectionResult {
  return sharedForce(record, threadId)
}

/** The identity matcher's "this message continues that goal": READY, PAUSED or drafting threads are promoted and the other ACTIVE one paused (INV-42, INV-39). */
export function focusThread(record: GoalGraphRecord, threadId: string): SchedulerSelectionResult {
  return sharedFocus(record, threadId)
}

/** The identity matcher's "this is a new goal": a thread that takes focus at once; the one that had it is paused as a `concurrent` sibling. */
export function startThread(record: GoalGraphRecord, description: string): SchedulerSelectionResult {
  return sharedStart(record, description, newGoalThread)
}

/** INV-42: maps the harness's task statuses back onto `threadId`'s tasks, by id (works for a thread since paused); DONE when every counted task is COMPLETE. */
export function syncThreadFromTaskGraph(
  record: GoalGraphRecord,
  threadId: string,
  taskGraphTasks: { id: string; status: GoalThread['tasks'][number]['status']; description?: string; depends_on?: string[]; risk_level?: 'LOW' | 'MEDIUM' | 'HIGH' }[],
): GoalGraphRecord {
  return sharedSync(record, threadId, taskGraphTasks)
}
