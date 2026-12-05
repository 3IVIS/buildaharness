import { recordRunAndSummarize, type MemoryAdapter, type PlanStatusSummary, type PlanStore } from '@buildaharness/runtime'
import type { TaskStatus } from '@buildaharness/harness'
import type { Plan } from './plan-builder.js'
import {
  planStore,
  createPlanRecord,
  createDraftPlanRecord,
  updatePlanFromRun,
  planCompletionPct,
  computePlanPosition,
  nextPendingTask,
  matchTaskCancelAttempt,
  type PlanRecord,
  type PlanPosition,
  type TaskCancelMatch,
  type PlanFsPersistence,
} from './plan-store.js'

type TaskStatuses = { id: string; status: TaskStatus }[]

/**
 * Thin constructor-scoped facade over the plan store (`planStore`, plan-store.ts: the shared `plans` part over `memory`) so TurnInterpreter,
 * HarnessBridge (mid-run `onCheckpoint`) and ResponseService (post-run planStatus assembly) share one collaborator instead of each
 * threading `memory` themselves. The pure helpers (`createPlanRecord`, `computePlanPosition`, ...) are plan-store.ts's.
 *
 * `fsPersistence` (plan mode's P5) is the same `{backend, workspaceRoot}` pair AssistantSession.undoWorkspace() resolves for
 * write_file/run_shell_command; `undefined` on a surface with no real filesystem (a browser tab): the store is then memory alone.
 */
export class PlanService {
  private readonly store: PlanStore<PlanRecord>

  constructor(memory: MemoryAdapter, fsPersistence?: PlanFsPersistence) {
    this.store = planStore(memory, fsPersistence)
  }

  loadActivePlan(sessionId: string): Promise<PlanRecord | null> {
    return this.store.loadActive(sessionId)
  }

  /** Unlike loadActivePlan, returns the stored record regardless of `mode` — used by plan mode's P1 drafting loop, which needs to resume a `mode: 'drafting'` record loadActivePlan would never return. */
  loadPlanRecord(sessionId: string): Promise<PlanRecord | null> {
    return this.store.load(sessionId)
  }

  createDraftPlanRecord(templateName: string | null): PlanRecord {
    return createDraftPlanRecord(templateName)
  }

  matchTaskCancelAttempt(message: string, plan: PlanRecord): TaskCancelMatch | null {
    return matchTaskCancelAttempt(message, plan)
  }

  cancelPlanTask(sessionId: string, plan: PlanRecord, taskId: string): Promise<PlanRecord> {
    return this.store.cancelTask(sessionId, plan, taskId)
  }

  editPlanTask(sessionId: string, plan: PlanRecord, taskId: string, newDescription: string): Promise<PlanRecord> {
    return this.store.editTask(sessionId, plan, taskId, newDescription)
  }

  abandonPlan(sessionId: string, plan: PlanRecord): Promise<void> {
    return this.store.abandon(sessionId, plan)
  }

  stagePlanForApproval(sessionId: string, plan: PlanRecord): Promise<PlanRecord> {
    return this.store.stage(sessionId, plan)
  }

  activatePlanRecord(sessionId: string, plan: PlanRecord): Promise<PlanRecord> {
    return this.store.activate(sessionId, plan)
  }

  savePlan(sessionId: string, plan: PlanRecord): Promise<void> {
    return this.store.save(sessionId, plan)
  }

  createPlanRecord(plan: Plan): PlanRecord {
    return createPlanRecord(plan)
  }

  updatePlanFromRun(plan: PlanRecord, taskGraphTasks: TaskStatuses, taskNotes?: Record<string, string>): PlanRecord {
    return updatePlanFromRun(plan, taskGraphTasks, taskNotes)
  }

  planCompletionPct(plan: PlanRecord): number {
    return planCompletionPct(plan)
  }

  computePlanPosition(plan: PlanRecord, taskGraphTasks: TaskStatuses): PlanPosition | null {
    return computePlanPosition(plan, taskGraphTasks)
  }

  nextPendingTask(plan: PlanRecord): ReturnType<typeof nextPendingTask> {
    return nextPendingTask(plan)
  }

  /** Persists `plan`'s current task statuses and returns the AssistantTurnResult.planStatus shape both the paused and success branches of ResponseService build identically. */
  saveAndSummarize(sessionId: string, plan: PlanRecord, taskGraphTasks: TaskStatuses, taskNotes?: Record<string, string>): Promise<{ plan: PlanRecord; completionPct: number; planStatus: PlanStatusSummary }> {
    return recordRunAndSummarize(this.store, sessionId, plan, taskGraphTasks, taskNotes)
  }
}
