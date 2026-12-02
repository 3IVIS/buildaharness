import { z } from 'zod'
import {
  createKeyedRecordStore, createGoalTreeStore, getActiveThread as sharedGetActiveThread, tasksForGoal as sharedTasksForGoal, readyThreads as sharedReadyThreads,
  mintConcurrentReadyThread as sharedMint, abandonThread as sharedAbandon, addThreadSuggestions as sharedAddSuggestions,
  type GoalTreeStore, type KeyedRecordStore, type MemoryAdapter, type NewGoalThreadInit,
} from '@buildaharness/runtime'
import { loadPlanRecord, type PlanFsPersistence, type PlanRecord } from './plan-store.js'

// Storage-taxonomy note (Phase 1 of plans/hierarchical_goal_tree_and_steering_plan.html): this is
// the personal-assistant's State tier, same as plan-store.ts's PlanRecord — see
// packages/aielia/README.md's "Memory, Knowledge, and the other four" section. Per Q1 (resolved
// 2026-09-22), GoalGraphRecord absorbs PlanRecord rather than coexisting with it: one GoalThread
// is what one PlanRecord used to be, just N of them, each carrying its own scheduler-facing
// `status` on top of the old plan shape. This module is schema-only and unused until Phase 4 —
// nothing in the running assistant reads or writes a GoalGraphRecord yet, so building it can't
// change any existing behavior (INV-43).

export const GoalThreadStatusSchema = z.enum(['READY', 'ACTIVE', 'BLOCKED', 'PAUSED', 'DONE', 'ABANDONED'])
export type GoalThreadStatus = z.infer<typeof GoalThreadStatusSchema>

/**
 * R3's two reasons for multiple root nodes, handled oppositely: `alternative` roots are competing
 * guesses at one intent (resolving one abandons the others), `concurrent` roots are genuinely
 * separate goals that coexist. Absent for a thread with no siblings needing disambiguation.
 */
export const SiblingRelationSchema = z.enum(['alternative', 'concurrent'])
export type SiblingRelation = z.infer<typeof SiblingRelationSchema>

const GoalTaskRecordSchema = z.object({
  id: z.string(),
  description: z.string(),
  depends_on: z.array(z.string()),
  status: z.enum(['PENDING', 'RUNNING', 'COMPLETE', 'FAILED', 'BLOCKED', 'HUMAN_REQUIRED']),
  riskLevel: z.enum(['LOW', 'MEDIUM', 'HIGH']).optional(),
  cancelled: z.boolean().optional(),
})
export type GoalTaskRecord = z.infer<typeof GoalTaskRecordSchema>

/**
 * A persisted next-step suggestion (R7) — what next-step-proposer.ts's `proposeNextSteps()` yields
 * for a thread that just reached DONE, minus `goalThreadId` (it lives on the thread that owns it).
 * Advisory only: a suggestion is never a task on the thread and is never executed; the user acts on
 * it, if at all, by simply asking. `promotion` records the confidence policy that admitted it
 * (`auto` = high confidence, `pending_confirm` = medium); `session_only` (low confidence)
 * suggestions are never persisted, so they don't appear here.
 */
export const ThreadSuggestionSchema = z.object({
  id: z.string(),
  description: z.string(),
  rationale: z.string(),
  confidence: z.enum(['high', 'medium', 'low']),
  promotion: z.enum(['auto', 'pending_confirm', 'session_only']),
  createdAt: z.string(),
})
export type ThreadSuggestion = z.infer<typeof ThreadSuggestionSchema>

const GoalThreadModeSchema = z.enum(['drafting', 'awaiting_approval', 'active', 'done', 'abandoned'])

/**
 * One node in the persisted goal DAG (R2). Absorbs PlanRecord's exact shape (Q1) — templateName
 * through updatedAt below are unchanged in meaning from PlanRecord — plus the fields that make a
 * thread schedulable: a stable `id` (PlanRecord had none, being a singleton), a scheduler-facing
 * `status` distinct from `mode` (which is about this thread's own Tier-2 drafting/approval
 * lifecycle, not whether the Scheduler may currently give it focus — see INV-40), and R3's sibling
 * relation for when this thread is one of several roots.
 */
export const GoalThreadSchema = z.object({
  id: z.string(),
  status: GoalThreadStatusSchema,
  relationToSiblings: SiblingRelationSchema.optional(),
  /** Sibling GoalThread ids this one is grouped with as competing/concurrent roots (R3). */
  siblingIds: z.array(z.string()).optional(),

  /** templateName..updatedAt: absorbed from PlanRecord unchanged (Q1). */
  templateName: z.string().nullable(),
  successCriteria: z.string(),
  rationale: z.string(),
  tasks: z.array(GoalTaskRecordSchema),
  mode: GoalThreadModeSchema,
  reviewNotes: z.array(z.string()).optional(),
  verifiedAt: z.string().optional(),
  executingOnPlan: z.boolean(),
  /** Advisory next steps proposed when this thread reached DONE — see ThreadSuggestionSchema. */
  suggestions: z.array(ThreadSuggestionSchema).optional(),
  trustApprovedSteps: z.boolean().optional(),
  planApprovalId: z.string().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
})
export type GoalThread = z.infer<typeof GoalThreadSchema>

/**
 * The persisted DAG itself (R2): `threads` is the full set of goal threads known this session,
 * `activeThreadId` is the O(1) current-focus pointer every downstream mechanism (classifier,
 * Scheduler, next-step proposer, Tier-2 scoping) needs answerable without a graph traversal —
 * see the "current-focus / task→goal linkage primitive" gap this plan's design brief calls out.
 * INV-38/39 (at most one ACTIVE thread, Scheduler is the sole writer of this pointer) are enforced
 * starting Phase 5, not here — this phase only defines the shape.
 */
export const GoalGraphRecordSchema = z.object({
  threads: z.array(GoalThreadSchema),
  activeThreadId: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
})
export type GoalGraphRecord = z.infer<typeof GoalGraphRecordSchema>

/** Same `{backend, workspaceRoot}` pair as PlanFsPersistence — a goal graph and its session's plan file live in the same workspace. */
export type GoalGraphFsPersistence = PlanFsPersistence

function goalGraphKey(sessionId: string): string {
  return `goalgraph:${sessionId}`
}

/**
 * The keyed record store (shared part) holding the goal graph JSON files of one workspace. The file name is the session id made
 * safe, with a hash of the original appended when it had to be rewritten (`safeFileStem`), so two sessions never share a file —
 * the file wins over the per-session memory record on load.
 */
function goalGraphFileStore(fsPersistence: GoalGraphFsPersistence): KeyedRecordStore<GoalGraphRecord> {
  return createKeyedRecordStore<GoalGraphRecord>({
    backend: fsPersistence.backend,
    dir: `${fsPersistence.workspaceRoot}/.buildaharness/goals`,
    suffix: '.goalgraph.json',
    upgrade: (value) => GoalGraphRecordSchema.parse(value),
  })
}

/**
 * Maps a `PlanRecord`'s `mode` to the new scheduler-facing `status` for the single thread it
 * migrates into. `active` keeps live continuity (`ACTIVE`, unchanged focus); `drafting`/
 * `awaiting_approval` become `READY` since a thread mid-Tier-2-drafting must never be
 * Scheduler-selectable (INV-40) and there's no Scheduler focus concept to preserve pre-migration
 * anyway; `done`/`abandoned` map straight across.
 */
function statusForMigratedPlan(mode: PlanRecord['mode']): GoalThreadStatus {
  switch (mode) {
    case 'active': return 'ACTIVE'
    case 'done': return 'DONE'
    case 'abandoned': return 'ABANDONED'
    case 'drafting':
    case 'awaiting_approval':
      return 'READY'
  }
}

/**
 * Wraps an existing `PlanRecord` into the single `GoalThread` it becomes under Q1's "absorb, don't
 * duplicate" resolution — nothing in `plan`'s own fields is dropped.
 */
export function createGoalThreadFromPlanRecord(plan: PlanRecord, id: string = crypto.randomUUID()): GoalThread {
  return {
    id,
    status: statusForMigratedPlan(plan.mode),
    templateName: plan.templateName,
    successCriteria: plan.successCriteria,
    rationale: plan.rationale,
    tasks: plan.tasks.map((t) => ({ id: t.id, description: t.description, depends_on: t.depends_on, status: t.status, riskLevel: t.riskLevel, cancelled: t.cancelled })),
    mode: plan.mode,
    reviewNotes: plan.reviewNotes,
    verifiedAt: plan.verifiedAt,
    executingOnPlan: plan.executingOnPlan,
    trustApprovedSteps: plan.trustApprovedSteps,
    planApprovalId: plan.planApprovalId,
    createdAt: plan.createdAt,
    updatedAt: plan.updatedAt,
  }
}

/** A fresh, empty goal graph — no threads, nothing active. */
export function createEmptyGoalGraphRecord(): GoalGraphRecord {
  const now = new Date().toISOString()
  return { threads: [], activeThreadId: null, createdAt: now, updatedAt: now }
}

/** Wraps a single pre-existing `PlanRecord` into a one-thread `GoalGraphRecord` — the migration path's output shape. */
export function createGoalGraphRecordFromPlanRecord(plan: PlanRecord): GoalGraphRecord {
  const thread = createGoalThreadFromPlanRecord(plan)
  const now = new Date().toISOString()
  return {
    threads: [thread],
    activeThreadId: thread.status === 'ACTIVE' ? thread.id : null,
    createdAt: plan.createdAt,
    updatedAt: now,
  }
}

/**
 * Makes this app's thread record from what the shared goal tree part knows of a new one. Key order is the stored file's.
 */
export function newGoalThread(init: NewGoalThreadInit): GoalThread {
  return {
    id: init.id,
    status: init.status,
    relationToSiblings: init.relationToSiblings,
    siblingIds: init.siblingIds,
    templateName: null,
    successCriteria: init.description,
    rationale: init.description,
    tasks: [],
    mode: init.mode,
    executingOnPlan: false,
    createdAt: init.now,
    updatedAt: init.now,
  }
}

/**
 * R2's O(1) locatability primitive: the currently-focused thread, found by a direct field lookup (`activeThreadId`), and only
 * when its own `status` is still `ACTIVE` (shared part `goal_tree`).
 */
export function getActiveThread(record: GoalGraphRecord): GoalThread | null {
  return sharedGetActiveThread(record)
}

/** R2's task→goal parent-link query — every task belonging to `goalId`. */
export function tasksForGoal(record: GoalGraphRecord, goalId: string): GoalTaskRecord[] {
  return sharedTasksForGoal(record, goalId)
}

/** Every thread the Scheduler could hand focus to right now: READY, and not mid-drafting or awaiting approval (INV-40). */
export function readyThreads(record: GoalGraphRecord): GoalThread[] {
  return sharedReadyThreads(record)
}

/**
 * R4's NEW_GOAL branch: pauses `pauseThreadId` (when ACTIVE), links it as a `concurrent` sibling, mints the new thread READY in
 * drafting mode. Never writes `activeThreadId` (INV-39). The logic is the shared part's.
 */
export function mintConcurrentReadyThread(record: GoalGraphRecord, description: string, pauseThreadId?: string | null): GoalGraphRecord {
  return sharedMint(record, description, pauseThreadId, newGoalThread)
}

/** R4's CANCEL_CURRENT branch — marks a thread ABANDONED. Kept for audit trail, never removed from `threads`. */
export function abandonThread(record: GoalGraphRecord, threadId: string): GoalGraphRecord {
  return sharedAbandon(record, threadId)
}

function goalGraphStore(memory: MemoryAdapter, fsPersistence?: GoalGraphFsPersistence): GoalTreeStore<GoalGraphRecord> {
  return createGoalTreeStore<GoalGraphRecord>({
    memory,
    memoryKey: goalGraphKey,
    files: fsPersistence ? goalGraphFileStore(fsPersistence) : undefined,
    parse: (value) => GoalGraphRecordSchema.parse(value),
    // A session that predates the goal graph has a plan record: it becomes the one thread of a graph, once.
    migrateLegacy: async (sessionId) => {
      const legacyPlan = await loadPlanRecord(memory, sessionId, fsPersistence)
      return legacyPlan ? createGoalGraphRecordFromPlanRecord(legacyPlan) : null
    },
    logPrefix: 'goal-graph-store',
    noun: 'goal graph',
  })
}

export async function saveGoalGraphRecord(memory: MemoryAdapter, sessionId: string, record: GoalGraphRecord, fsPersistence?: GoalGraphFsPersistence): Promise<void> {
  await goalGraphStore(memory, fsPersistence).save(sessionId, record)
}

/**
 * Removes `sessionId`'s goal graph from memory and, when configured, its JSON file (the file wins over the memory record on load, so
 * deleting only the record would bring the old goals straight back). Used when a conversation ends: a fresh conversation must not keep
 * the old one's goals or the next steps saved on them. Never throws on the file.
 */
export async function deleteGoalGraphRecord(memory: MemoryAdapter, sessionId: string, fsPersistence?: GoalGraphFsPersistence): Promise<void> {
  await goalGraphStore(memory, fsPersistence).remove(sessionId)
}

/**
 * Loads `sessionId`'s goal graph, migrating a pre-existing `PlanRecord` in place the first time this is called for a session that
 * predates this mechanism (the old record's data is never dropped, just re-shaped and persisted once). When `fsPersistence` is
 * configured and its JSON file exists, that file wins over the memory record and is written back into `memory` so the two never
 * stay split (INV-33's discipline).
 */
export async function loadGoalGraphRecord(memory: MemoryAdapter, sessionId: string, fsPersistence?: GoalGraphFsPersistence): Promise<GoalGraphRecord | null> {
  return goalGraphStore(memory, fsPersistence).load(sessionId)
}

/**
 * Appends advisory `suggestions` to `threadId`, skipping any whose description (case-insensitive, trimmed) the thread already
 * carries. `session_only` suggestions are dropped. A `threadId` not present is a no-op.
 */
export function addThreadSuggestions(record: GoalGraphRecord, threadId: string, suggestions: ThreadSuggestion[]): GoalGraphRecord {
  return sharedAddSuggestions(record, threadId, suggestions)
}
