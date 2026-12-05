import type { FsBackend } from '../memory/fs-backend'
import type { MemoryAdapter } from '../memory/adapter'
import { atomicWriteText, createKeyedRecordStore, safeFileStem, type KeyedRecordStore } from './keyed-record'

/**
 * Durable plans: the stored record of a multi-step plan of one session, its state machine (drafting, awaiting approval, active,
 * done, abandoned), progress, and edits of single tasks. The record type is the app's own: this part asks only for the fields
 * below and keeps every other field of the record as it is.
 */

export type PlanTaskStatus = 'PENDING' | 'RUNNING' | 'COMPLETE' | 'FAILED' | 'BLOCKED' | 'HUMAN_REQUIRED'
export type PlanMode = 'drafting' | 'awaiting_approval' | 'active' | 'done' | 'abandoned'

/** What the part reads and writes of a task. */
export interface PlanTaskBase {
  id: string
  description: string
  depends_on: string[]
  status: PlanTaskStatus
  /** True once the user cancelled the task; its status is then COMPLETE so dependents unblock. */
  cancelled?: boolean
  /** Why the last attempt did not count as done. Cleared once the task completes. */
  statusNote?: string
}

/** What the part reads and writes of a plan record. */
export interface PlanRecordBase<TTask extends PlanTaskBase = PlanTaskBase> {
  templateName: string | null
  successCriteria: string
  tasks: TTask[]
  mode: PlanMode
  /** Whether the run advances through the tasks without a pause per step. */
  executingOnPlan: boolean
  /** Set only while the plan awaits approval: ties the answer to exactly the staged snapshot. */
  planApprovalId?: string
  updatedAt: string
}

export interface PlanPositionOf {
  templateName: string | null
  stepIndex: number
  stepCount: number
  currentTaskDescription: string
  completionPct: number
}

type TaskStatuses = { id: string; status: PlanTaskStatus }[]

/** RUNNING is a mid-run status only: a task not finished when a run ended needs a fresh attempt, so it rests as PENDING. */
function normalizeRestingStatus(status: PlanTaskStatus): PlanTaskStatus {
  return status === 'RUNNING' ? 'PENDING' : status
}

/**
 * Folds the statuses a run ended with into the plan's tasks. A fresh note wins; an old one survives only while the task stays
 * FAILED. The plan is `done` (and stops executing) once every task is COMPLETE. Pure.
 */
export function updatePlanFromRun<T extends PlanRecordBase>(plan: T, taskStatuses: TaskStatuses, taskNotes?: Record<string, string>, now: () => string = () => new Date().toISOString()): T {
  const statusById = new Map(taskStatuses.map((t) => [t.id, normalizeRestingStatus(t.status)]))
  const tasks = plan.tasks.map((t) => {
    const status = statusById.get(t.id) ?? t.status
    const note = taskNotes?.[t.id] ?? (status === 'FAILED' ? t.statusNote : undefined)
    const { statusNote: _drop, ...rest } = t
    return note ? { ...rest, status, statusNote: note } : { ...rest, status }
  }) as T['tasks']
  const allComplete = tasks.length > 0 && tasks.every((t) => t.status === 'COMPLETE')
  return {
    ...plan,
    tasks,
    mode: allComplete ? 'done' : plan.mode,
    executingOnPlan: allComplete ? false : plan.executingOnPlan,
    updatedAt: now(),
  }
}

/** Cancelled tasks count on neither side: no plan with tasks is 0%, a plan whose tasks were all cancelled is 100%. */
export function planCompletionPct(plan: Pick<PlanRecordBase, 'tasks'>): number {
  if (plan.tasks.length === 0) return 0
  const relevant = plan.tasks.filter((t) => !t.cancelled)
  if (relevant.length === 0) return 100
  return (relevant.filter((t) => t.status === 'COMPLETE').length / relevant.length) * 100
}

/** Where a possibly mid-run status list stands in the plan: the RUNNING task, else the last COMPLETE one, else the first. The plan's task order is the order. */
export function computePlanPosition(plan: Pick<PlanRecordBase, 'tasks' | 'templateName'>, taskStatuses: TaskStatuses): PlanPositionOf | null {
  if (plan.tasks.length === 0) return null
  const statusById = new Map(taskStatuses.map((t) => [t.id, t.status]))
  let idx = plan.tasks.findIndex((t) => statusById.get(t.id) === 'RUNNING')
  if (idx === -1) {
    for (let i = plan.tasks.length - 1; i >= 0; i--) {
      if (statusById.get(plan.tasks[i].id) === 'COMPLETE') { idx = i; break }
    }
  }
  if (idx === -1) idx = 0
  const completedCount = plan.tasks.filter((t) => statusById.get(t.id) === 'COMPLETE').length
  return {
    templateName: plan.templateName,
    stepIndex: idx + 1,
    stepCount: plan.tasks.length,
    currentTaskDescription: plan.tasks[idx].description,
    completionPct: (completedCount / plan.tasks.length) * 100,
  }
}

/** The next task that is not COMPLETE, in plan order; null when all are. */
export function nextPendingTask<T extends PlanTaskBase>(plan: { tasks: T[] }): T | null {
  return plan.tasks.find((t) => t.status !== 'COMPLETE') ?? null
}

const STATUS_ICON: Record<PlanTaskStatus, string> = {
  PENDING: '○',
  RUNNING: '▶',
  COMPLETE: '✓',
  FAILED: '✗',
  BLOCKED: '✗',
  HUMAN_REQUIRED: '~',
}

/** The plan's progress as text: one line per task with its status, and the success criteria. */
export function formatPlanProgress(plan: Pick<PlanRecordBase, 'tasks' | 'templateName' | 'successCriteria'>): string {
  const lines = [
    `Plan: ${plan.templateName} (${planCompletionPct(plan).toFixed(1)}% complete)`,
    '',
    'Task statuses:',
    ...plan.tasks.map((t) => `  ${t.cancelled ? '⊘' : STATUS_ICON[t.status]} [${t.cancelled ? 'CANCELLED' : t.status}] ${t.id} — ${t.description}`),
    '',
    `Success criteria: ${plan.successCriteria}`,
  ]
  return lines.join('\n')
}

/** The plan moved to `awaiting_approval` with a fresh approval id. Pure apart from the id and the time. */
export function stagedPlan<T extends PlanRecordBase>(plan: T, now: () => string = () => new Date().toISOString()): T {
  return { ...plan, mode: 'awaiting_approval', planApprovalId: crypto.randomUUID(), updatedAt: now() }
}

/** The plan moved to `active` and executing; the approval id is cleared. */
export function activatedPlan<T extends PlanRecordBase>(plan: T, now: () => string = () => new Date().toISOString()): T {
  return { ...plan, mode: 'active', executingOnPlan: true, planApprovalId: undefined, updatedAt: now() }
}

/** The plan moved to `abandoned` and not executing. */
export function abandonedPlan<T extends PlanRecordBase>(plan: T, now: () => string = () => new Date().toISOString()): T {
  return { ...plan, mode: 'abandoned', executingOnPlan: false, updatedAt: now() }
}

/** One task cancelled: flagged, and COMPLETE so the tasks that wait on it can run. The plan stays as it is. */
export function cancelledTaskPlan<T extends PlanRecordBase>(plan: T, taskId: string, now: () => string = () => new Date().toISOString()): T {
  const tasks = plan.tasks.map((t) => (t.id === taskId ? { ...t, status: 'COMPLETE' as const, cancelled: true } : t)) as T['tasks']
  return { ...plan, tasks, updatedAt: now() }
}

/** One task's description changed; it is not marked complete. */
export function editedTaskPlan<T extends PlanRecordBase>(plan: T, taskId: string, description: string, now: () => string = () => new Date().toISOString()): T {
  const tasks = plan.tasks.map((t) => (t.id === taskId ? { ...t, description } : t)) as T['tasks']
  return { ...plan, tasks, updatedAt: now() }
}

/** The shape every plan record needs, as the check on a file that may have been edited by hand. */
export function hasPlanTasks(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false
  const v = value as Record<string, unknown>
  if (!Array.isArray(v.tasks)) return false
  return v.tasks.every((t) => {
    if (typeof t !== 'object' || t === null) return false
    const task = t as Record<string, unknown>
    return typeof task.id === 'string' && typeof task.description === 'string' && Array.isArray(task.depends_on) && typeof task.status === 'string'
  })
}

export interface PlanFileMirror<T> {
  backend: FsBackend
  /** The folder of the mirrored files. */
  dir: string
  /** The JSON file's suffix. Default `.plan.json`. */
  jsonSuffix?: string
  /** A generated text view written beside the JSON (never read back): its suffix and what it holds. Without it, no view is written. */
  view?: { suffix: string; render: (plan: T) => string }
}

export interface PlanStoreOptions<T extends PlanRecordBase> {
  memory: MemoryAdapter
  /** The memory key is `${keyPrefix}${sessionId}`. Default `plan:`. */
  keyPrefix?: string
  /** The files mirror. Without it memory alone is the store. */
  mirror?: PlanFileMirror<T>
  /** Whether a read value is a plan record (before `upgrade`). Default `hasPlanTasks`. */
  validate?: (value: unknown) => boolean
  /** Maps a stored record of an older format to the current one. Applied to what memory returns and to a valid file. */
  upgrade?: (value: unknown) => T
  /** The start of the console messages about a mirror problem. Default `plan-store`. */
  label?: string
  /** The time stamp of a change. Default the current time. */
  now?: () => string
}

export interface PlanStore<T extends PlanRecordBase> {
  /** The stored record whatever its mode. A valid file wins over memory and is written back into memory; null when none. */
  load(sessionId: string): Promise<T | null>
  /** The record only while its mode is `active`. */
  loadActive(sessionId: string): Promise<T | null>
  /** Mirror file first (a failure there is logged, never thrown), then memory. */
  save(sessionId: string, plan: T): Promise<void>
  /** Removes the mirrored files; never throws. */
  deleteFiles(sessionId: string): Promise<void>
  stage(sessionId: string, plan: T): Promise<T>
  activate(sessionId: string, plan: T): Promise<T>
  abandon(sessionId: string, plan: T): Promise<void>
  cancelTask(sessionId: string, plan: T, taskId: string): Promise<T>
  editTask(sessionId: string, plan: T, taskId: string, description: string): Promise<T>
  /** `updatePlanFromRun`, saved. */
  recordRun(sessionId: string, plan: T, taskStatuses: TaskStatuses, taskNotes?: Record<string, string>): Promise<T>
}

/**
 * The stored plan of each session: memory is the record, an optional folder of JSON files (plus a text view) mirrors it and wins
 * on load, so a hand edit between turns takes effect and memory catches up. A write that dies half way leaves the mirror file
 * whole (old or new), never torn.
 */
export function createPlanStore<T extends PlanRecordBase>(options: PlanStoreOptions<T>): PlanStore<T> {
  const { memory, keyPrefix = 'plan:', mirror, label = 'plan-store' } = options
  const now = options.now ?? (() => new Date().toISOString())
  const validate = options.validate ?? hasPlanTasks
  const upgrade = options.upgrade ?? ((v: unknown) => v as T)
  const key = (sessionId: string): string => `${keyPrefix}${sessionId}`

  const files: KeyedRecordStore<T> | undefined = mirror
    ? createKeyedRecordStore<T>({
        backend: mirror.backend,
        dir: mirror.dir,
        suffix: mirror.jsonSuffix ?? '.plan.json',
        // The file is hand-editable, so a valid JSON document of the wrong shape must fall back to memory.
        validate,
        upgrade: (value) => (validate(value) ? upgrade(value) : value),
      })
    : undefined
  const viewPath = (sessionId: string): string | undefined => (mirror?.view ? `${mirror.dir}/${safeFileStem(sessionId)}${mirror.view.suffix}` : undefined)

  const readFile = async (sessionId: string): Promise<T | undefined> => {
    if (!files) return undefined
    const read = await files.get(sessionId)
    if (read.status === 'ok') return read.value
    if (read.status === 'corrupt') {
      if (read.reason === 'invalid') console.error(`${label}: plan file for session ${sessionId} has an invalid shape; ignoring it`)
      else console.error(`${label}: reading plan file for session ${sessionId} failed:`, read.error)
    }
    return undefined
  }

  const writeFiles = async (sessionId: string, plan: T): Promise<void> => {
    if (!mirror || !files) return
    try {
      await files.put(sessionId, plan)
      const view = viewPath(sessionId)
      if (view && mirror.view) await atomicWriteText(mirror.backend, view, mirror.view.render(plan))
    } catch (err) {
      console.error(`${label}: writing plan files for session ${sessionId} failed:`, err)
    }
  }

  const store: PlanStore<T> = {
    async load(sessionId) {
      const fromFile = await readFile(sessionId)
      if (fromFile !== undefined) {
        await memory.set(key(sessionId), fromFile)
        return fromFile
      }
      const stored = await memory.get(key(sessionId))
      if (!stored) return null
      return upgrade(stored)
    },
    async loadActive(sessionId) {
      const record = await store.load(sessionId)
      if (!record || record.mode !== 'active') return null
      return record
    },
    async save(sessionId, plan) {
      if (mirror) await writeFiles(sessionId, plan)
      await memory.set(key(sessionId), plan)
    },
    async deleteFiles(sessionId) {
      if (!mirror || !files) return
      try {
        await files.remove(sessionId)
        const view = viewPath(sessionId)
        if (view) await mirror.backend.removeFile(view)
      } catch (err) {
        console.error(`${label}: removing plan files for session ${sessionId} failed:`, err)
      }
    },
    async stage(sessionId, plan) {
      const updated = stagedPlan(plan, now)
      await store.save(sessionId, updated)
      return updated
    },
    async activate(sessionId, plan) {
      const updated = activatedPlan(plan, now)
      await store.save(sessionId, updated)
      return updated
    },
    async abandon(sessionId, plan) {
      await store.save(sessionId, abandonedPlan(plan, now))
    },
    async cancelTask(sessionId, plan, taskId) {
      const updated = cancelledTaskPlan(plan, taskId, now)
      await store.save(sessionId, updated)
      return updated
    },
    async editTask(sessionId, plan, taskId, description) {
      const updated = editedTaskPlan(plan, taskId, description, now)
      await store.save(sessionId, updated)
      return updated
    },
    async recordRun(sessionId, plan, taskStatuses, taskNotes) {
      const updated = updatePlanFromRun(plan, taskStatuses, taskNotes, now)
      await store.save(sessionId, updated)
      return updated
    },
  }
  return store
}
