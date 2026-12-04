import type { ILLMClient, TokenUsage } from '../llm-client'
import type { MemoryAdapter } from '../memory/adapter'
import type { KeyedRecordStore } from './keyed-record'
import { askModel } from './ask-model'

/*
 * The goal tree: goals kept as threads with a status, a parent link to their siblings and a task list; the scheduler that
 * gives one thread focus; the read view over it; what a message that arrives mid-task does to it; and which goal a message
 * belongs to. The app's own goal record type is a parameter: these functions need only the fields of `GoalThreadBase` and
 * `GoalGraphBase`, and a function that makes the app's thread (`NewGoalThread`).
 */

export type GoalStatus = 'READY' | 'ACTIVE' | 'BLOCKED' | 'PAUSED' | 'DONE' | 'ABANDONED'
/** `alternative` roots are competing guesses at one intent, `concurrent` roots are separate goals that coexist. */
export type GoalSiblingRelation = 'alternative' | 'concurrent'
export type GoalMode = 'drafting' | 'awaiting_approval' | 'active' | 'done' | 'abandoned'
export type GoalTaskStatus = 'PENDING' | 'RUNNING' | 'COMPLETE' | 'FAILED' | 'BLOCKED' | 'HUMAN_REQUIRED'

export interface GoalTask {
  id: string
  description: string
  depends_on: string[]
  status: GoalTaskStatus
  riskLevel?: 'LOW' | 'MEDIUM' | 'HIGH'
  cancelled?: boolean
}

export interface GoalSuggestion {
  id: string
  description: string
  rationale: string
  confidence: 'high' | 'medium' | 'low'
  promotion: 'auto' | 'pending_confirm' | 'session_only'
  createdAt: string
}

export interface GoalThreadBase {
  id: string
  status: GoalStatus
  relationToSiblings?: GoalSiblingRelation
  siblingIds?: string[]
  /** What the goal is for: shown in the view and given to the matcher and the steering judgement. */
  successCriteria: string
  tasks: GoalTask[]
  mode: GoalMode
  suggestions?: GoalSuggestion[]
  createdAt: string
  updatedAt: string
}

export interface GoalGraphBase<T extends GoalThreadBase = GoalThreadBase> {
  threads: T[]
  /** The current-focus pointer. Only the scheduler functions here write it. */
  activeThreadId: string | null
  createdAt: string
  updatedAt: string
}

type ThreadOf<R extends GoalGraphBase> = R['threads'][number]

/** What the part knows of a thread it is about to make; the app fills in the rest of its own record. */
export interface NewGoalThreadInit {
  id: string
  status: GoalStatus
  mode: GoalMode
  /** The goal text (the thread's success criteria and rationale). */
  description: string
  relationToSiblings: GoalSiblingRelation | undefined
  siblingIds: string[] | undefined
  now: string
}
export type NewGoalThread<R extends GoalGraphBase> = (init: NewGoalThreadInit) => ThreadOf<R>

const nowIso = (): string => new Date().toISOString()

// ---------------------------------------------------------------- queries

/** The focused thread, found by the pointer and only when its own status is still ACTIVE. */
export function getActiveThread<R extends GoalGraphBase>(record: R): ThreadOf<R> | null {
  if (!record.activeThreadId) return null
  const thread = record.threads.find((t) => t.id === record.activeThreadId)
  return thread && thread.status === 'ACTIVE' ? thread : null
}

export function tasksForGoal<R extends GoalGraphBase>(record: R, goalId: string): ThreadOf<R>['tasks'] {
  const thread = record.threads.find((t) => t.id === goalId)
  return thread ? thread.tasks : []
}

/** Threads the scheduler could give focus to: READY, and not being drafted or waiting for approval. */
export function readyThreads<R extends GoalGraphBase>(record: R): ThreadOf<R>[] {
  return record.threads.filter((t) => t.status === 'READY' && t.mode !== 'drafting' && t.mode !== 'awaiting_approval')
}

// ---------------------------------------------------------------- writes that are not focus

/**
 * A new goal that is separate from the current one: made READY in drafting mode. `pauseThreadId`, when it is ACTIVE, is paused
 * and linked to the new thread as a concurrent sibling. Never writes the focus pointer.
 */
export function mintConcurrentReadyThread<R extends GoalGraphBase>(record: R, description: string, pauseThreadId: string | null | undefined, newThread: NewGoalThread<R>): R {
  const now = nowIso()
  const newId = crypto.randomUUID()
  const created = newThread({
    id: newId,
    status: 'READY',
    mode: 'drafting',
    description,
    relationToSiblings: pauseThreadId ? 'concurrent' : undefined,
    siblingIds: pauseThreadId ? [pauseThreadId] : undefined,
    now,
  })
  const threads = record.threads.map((t) => {
    if (t.id !== pauseThreadId) return t
    const siblingIds = [...(t.siblingIds ?? []), newId]
    return { ...t, status: t.status === 'ACTIVE' ? ('PAUSED' as const) : t.status, relationToSiblings: 'concurrent' as const, siblingIds, updatedAt: now }
  })
  return { ...record, threads: [...threads, created], updatedAt: now }
}

/** Marks a thread ABANDONED. It stays in the list as a trail. */
export function abandonThread<R extends GoalGraphBase>(record: R, threadId: string): R {
  const now = nowIso()
  const threads = record.threads.map((t) => (t.id === threadId ? { ...t, status: 'ABANDONED' as const, updatedAt: now } : t))
  return { ...record, threads, updatedAt: now }
}

/**
 * Appends next-step suggestions to a thread, skipping any whose description (trimmed, any case) it already has. `session_only`
 * ones are dropped. An unknown thread id changes nothing.
 */
export function addThreadSuggestions<R extends GoalGraphBase>(record: R, threadId: string, suggestions: GoalSuggestion[]): R {
  const persistable = suggestions.filter((sg) => sg.promotion !== 'session_only')
  if (persistable.length === 0) return record
  const stamp = nowIso()
  const threads = record.threads.map((t) => {
    if (t.id !== threadId) return t
    const existing = t.suggestions ?? []
    const seen = new Set(existing.map((sg) => sg.description.trim().toLowerCase()))
    const fresh = persistable.filter((sg) => {
      const key = sg.description.trim().toLowerCase()
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    return fresh.length === 0 ? t : { ...t, suggestions: [...existing, ...fresh], updatedAt: stamp }
  })
  return { ...record, threads, updatedAt: stamp }
}

// ---------------------------------------------------------------- scheduler

export interface SchedulerSelection<R extends GoalGraphBase> {
  record: R
  activeThreadId: string | null
  switched: boolean
}

function pickFifo<T extends GoalThreadBase>(candidates: T[]): T {
  return [...candidates].sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0]
}

/** Promotes `next` to ACTIVE and pauses any other ACTIVE thread, so one thread has focus by construction. */
function activate<R extends GoalGraphBase>(record: R, next: ThreadOf<R>): R {
  const stamp = nowIso()
  const threads = record.threads.map((t) => {
    if (t.id === next.id) return { ...t, status: 'ACTIVE' as const, updatedAt: stamp }
    if (t.status === 'ACTIVE') return { ...t, status: 'PAUSED' as const, updatedAt: stamp }
    return t
  })
  return { ...record, threads, activeThreadId: next.id, updatedAt: stamp }
}

/** A thread that has focus keeps it. With none, the READY thread that has waited longest gets it. With none eligible, nothing changes. */
export function selectActiveThread<R extends GoalGraphBase>(record: R): SchedulerSelection<R> {
  const current = getActiveThread(record)
  if (current) return { record, activeThreadId: current.id, switched: false }
  const candidates = readyThreads(record)
  if (candidates.length === 0) return { record, activeThreadId: record.activeThreadId, switched: false }
  const next = pickFifo(candidates)
  return { record: activate(record, next), activeThreadId: next.id, switched: true }
}

/** Gives focus to `threadId` now when it is eligible (the same rules as `selectActiveThread`); otherwise runs the ordinary selection. */
export function forceActivateThread<R extends GoalGraphBase>(record: R, threadId: string): SchedulerSelection<R> {
  const target = record.threads.find((t) => t.id === threadId)
  const eligible = target && readyThreads(record).some((t) => t.id === threadId)
  if (!eligible || !target) return selectActiveThread(record)
  if (getActiveThread(record)?.id === target.id) return { record, activeThreadId: target.id, switched: false }
  return { record: activate(record, target), activeThreadId: target.id, switched: true }
}

/**
 * The user's own switch: a READY, PAUSED or drafting thread gets focus (a drafting one becomes `active`) and the one that had
 * it is paused. A BLOCKED, DONE, ABANDONED or already focused thread is left as it is.
 */
export function focusThread<R extends GoalGraphBase>(record: R, threadId: string): SchedulerSelection<R> {
  const target = record.threads.find((t) => t.id === threadId)
  if (!target) return { record, activeThreadId: record.activeThreadId, switched: false }
  if (getActiveThread(record)?.id === target.id) return { record, activeThreadId: target.id, switched: false }
  if (target.status !== 'READY' && target.status !== 'PAUSED') return { record, activeThreadId: record.activeThreadId, switched: false }
  const adopted: R = {
    ...record,
    threads: record.threads.map((t) => (t.id === target.id && (t.mode === 'drafting' || t.mode === 'awaiting_approval') ? { ...t, mode: 'active' as const } : t)),
  }
  return { record: activate(adopted, adopted.threads.find((t) => t.id === target.id) as ThreadOf<R>), activeThreadId: target.id, switched: true }
}

/** A new goal that takes focus at once. The one that had it is paused and linked as a concurrent sibling. The text is cut to one short line. */
export function startThread<R extends GoalGraphBase>(record: R, description: string, newThread: NewGoalThread<R>): SchedulerSelection<R> {
  const now = nowIso()
  const id = crypto.randomUUID()
  const summary = description.replace(/\s+/g, ' ').trim().slice(0, 200)
  const pausedId = getActiveThread(record)?.id ?? null
  const fresh = newThread({
    id,
    status: 'ACTIVE',
    mode: 'active',
    description: summary,
    relationToSiblings: pausedId ? 'concurrent' : undefined,
    siblingIds: pausedId ? [pausedId] : undefined,
    now,
  })
  const threads = record.threads.map((t) => {
    if (t.id === pausedId) return { ...t, status: 'PAUSED' as const, relationToSiblings: 'concurrent' as const, siblingIds: [...(t.siblingIds ?? []), id], updatedAt: now }
    if (t.status === 'ACTIVE') return { ...t, status: 'PAUSED' as const, updatedAt: now }
    return t
  })
  return { record: { ...record, threads: [...threads, fresh], activeThreadId: id, updatedAt: now }, activeThreadId: id, switched: true }
}

export interface TaskGraphTask {
  id: string
  status: GoalTaskStatus
  description?: string
  depends_on?: string[]
  risk_level?: 'LOW' | 'MEDIUM' | 'HIGH'
}

/**
 * Copies task statuses of a run onto a thread, found by id (so a thread that has been paused since still gets its result). A
 * thread with no tasks takes the ones the run had (unless it is still drafting). It becomes DONE when every task that is not
 * cancelled is COMPLETE, and an empty list is not done. An unknown id changes nothing.
 */
export function syncThreadFromTaskGraph<R extends GoalGraphBase>(record: R, threadId: string, taskGraphTasks: TaskGraphTask[]): R {
  const statusById = new Map(taskGraphTasks.map((t) => [t.id, t.status === 'RUNNING' ? ('PENDING' as const) : t.status]))
  const stamp = nowIso()
  const threads = record.threads.map((t) => {
    if (t.id !== threadId) return t
    const adopted: GoalTask[] =
      t.tasks.length === 0 && t.mode !== 'drafting'
        ? taskGraphTasks.map((task) => ({ id: task.id, description: task.description ?? task.id, depends_on: task.depends_on ?? [], status: statusById.get(task.id) ?? task.status, ...(task.risk_level ? { riskLevel: task.risk_level } : {}) }))
        : t.tasks
    const tasks = adopted.map((task) => ({ ...task, status: statusById.get(task.id) ?? task.status }))
    const counted = tasks.filter((task) => !task.cancelled)
    const finished = counted.length > 0 && counted.every((task) => task.status === 'COMPLETE')
    if (finished && t.status !== 'DONE' && t.status !== 'ABANDONED') {
      return { ...t, tasks, status: 'DONE' as const, mode: 'done' as const, updatedAt: stamp }
    }
    return { ...t, tasks, updatedAt: stamp }
  })
  return { ...record, threads, updatedAt: stamp }
}

// ---------------------------------------------------------------- view

export type GoalThreadVisibility = 'suggested_not_committed' | 'done' | 'freshly_computed' | 'carried_over'

export function classifyThreadVisibility(thread: Pick<GoalThreadBase, 'status' | 'mode' | 'createdAt' | 'updatedAt'>): GoalThreadVisibility {
  if (thread.status === 'DONE') return 'done'
  if (thread.mode === 'drafting') return 'suggested_not_committed'
  return thread.createdAt === thread.updatedAt ? 'freshly_computed' : 'carried_over'
}

export interface GoalTaskSummary {
  total: number
  complete: number
  failed: number
  pending: number
}

export interface GoalThreadView {
  id: string
  status: GoalStatus
  visibility: GoalThreadVisibility
  successCriteria: string
  tasks: GoalTaskSummary
  relationToSiblings?: GoalSiblingRelation
  siblingIds?: string[]
  isActive: boolean
  suggestions?: { description: string; rationale: string; confidence: 'high' | 'medium' | 'low' }[]
  createdAt: string
  updatedAt: string
}

export interface GoalGraphView {
  activeThreadId: string | null
  threads: GoalThreadView[]
}

export function summarizeGoalTasks(thread: Pick<GoalThreadBase, 'tasks'>): GoalTaskSummary {
  return {
    total: thread.tasks.length,
    complete: thread.tasks.filter((t) => t.status === 'COMPLETE').length,
    failed: thread.tasks.filter((t) => t.status === 'FAILED').length,
    pending: thread.tasks.filter((t) => t.status === 'PENDING' || t.status === 'RUNNING' || t.status === 'BLOCKED' || t.status === 'HUMAN_REQUIRED').length,
  }
}

export function goalThreadView(thread: GoalThreadBase, activeThreadId: string | null): GoalThreadView {
  return {
    id: thread.id,
    status: thread.status,
    visibility: classifyThreadVisibility(thread),
    successCriteria: thread.successCriteria,
    tasks: summarizeGoalTasks(thread),
    relationToSiblings: thread.relationToSiblings,
    siblingIds: thread.siblingIds,
    isActive: thread.id === activeThreadId && thread.status === 'ACTIVE',
    suggestions: thread.suggestions && thread.suggestions.length > 0 ? thread.suggestions.map(({ description, rationale, confidence }) => ({ description, rationale, confidence })) : undefined,
    createdAt: thread.createdAt,
    updatedAt: thread.updatedAt,
  }
}

/** A read-only projection of a record, or the empty view when there is none. */
export function goalGraphView(record: GoalGraphBase | null | undefined): GoalGraphView {
  if (!record) return { activeThreadId: null, threads: [] }
  return { activeThreadId: record.activeThreadId, threads: record.threads.map((t) => goalThreadView(t, record.activeThreadId)) }
}

// ---------------------------------------------------------------- from a plan record

/** What a plan record must carry to become a goal thread: the fields of `PlanRecordBase` plus the ones a thread keeps. */
export interface PlanForGoal {
  templateName: string | null
  successCriteria: string
  rationale: string
  tasks: { id: string; description: string; depends_on: string[]; status: GoalTaskStatus; riskLevel?: 'LOW' | 'MEDIUM' | 'HIGH'; cancelled?: boolean }[]
  mode: GoalMode
  reviewNotes?: string[]
  verifiedAt?: string
  executingOnPlan: boolean
  trustApprovedSteps?: boolean
  planApprovalId?: string
  createdAt: string
  updatedAt: string
}

/** The fields a thread made from a plan record has, in the order a stored thread lists them. */
export interface GoalThreadFromPlan extends GoalThreadBase {
  templateName: string | null
  rationale: string
  reviewNotes?: string[]
  verifiedAt?: string
  executingOnPlan: boolean
  trustApprovedSteps?: boolean
  planApprovalId?: string
}

/**
 * The scheduler status of the single thread a plan record migrates into. `active` keeps the focus (ACTIVE); `drafting` and `awaiting_approval`
 * become READY (a thread mid-drafting is never selectable, and there was no focus to keep); `done` and `abandoned` map across.
 */
export function goalStatusForPlanMode(mode: GoalMode): GoalStatus {
  switch (mode) {
    case 'active': return 'ACTIVE'
    case 'done': return 'DONE'
    case 'abandoned': return 'ABANDONED'
    case 'drafting':
    case 'awaiting_approval':
      return 'READY'
  }
}

/** A plan record as the one goal thread it becomes: nothing in the plan's own fields is dropped. */
export function goalThreadFromPlan(plan: PlanForGoal, id: string = crypto.randomUUID()): GoalThreadFromPlan {
  return {
    id,
    status: goalStatusForPlanMode(plan.mode),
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

/** A single plan record wrapped into a one-thread goal graph: the migration path's output. The focus pointer is set only when the thread is ACTIVE. */
export function goalGraphFromPlan(plan: PlanForGoal, now: () => string = nowIso): GoalGraphBase<GoalThreadFromPlan> {
  const thread = goalThreadFromPlan(plan)
  return { threads: [thread], activeThreadId: thread.status === 'ACTIVE' ? thread.id : null, createdAt: plan.createdAt, updatedAt: now() }
}

// ---------------------------------------------------------------- store

export interface GoalTreeStoreOptions<R extends GoalGraphBase> {
  memory: MemoryAdapter
  /** The memory key of a session's record. */
  memoryKey: (sessionId: string) => string
  /** The file mirror, when there is one. The file wins over the memory record on load. */
  files?: KeyedRecordStore<R>
  /** Checks a record read from memory. */
  parse: (value: unknown) => R
  /** Builds a record from an older kind of state the first time a session has none (saved once, never read again). */
  migrateLegacy?: (sessionId: string) => Promise<R | null>
  /** Start of the log lines on a file failure, and what the record is called in them. */
  logPrefix?: string
  noun?: string
}

export interface GoalTreeStore<R extends GoalGraphBase> {
  load(sessionId: string): Promise<R | null>
  save(sessionId: string, record: R): Promise<void>
  /** Removes the record from memory and the file; never throws on the file. */
  remove(sessionId: string): Promise<void>
}

/**
 * Keeps one goal record per session in memory and, when `files` is given, as a file. A failed file write is logged and the
 * memory record is still written. A corrupt file is logged and ignored.
 */
export function createGoalTreeStore<R extends GoalGraphBase>(options: GoalTreeStoreOptions<R>): GoalTreeStore<R> {
  const { memory, memoryKey, files, parse, migrateLegacy, logPrefix = 'goal-tree', noun = 'goal tree' } = options
  const save = async (sessionId: string, record: R): Promise<void> => {
    if (files) {
      try {
        await files.put(sessionId, record)
      } catch (err) {
        console.error(`${logPrefix}: writing ${noun} file for session ${sessionId} failed:`, err)
      }
    }
    await memory.set(memoryKey(sessionId), record)
  }
  return {
    save,
    async load(sessionId) {
      if (files) {
        const read = await files.get(sessionId)
        if (read.status === 'ok') {
          await memory.set(memoryKey(sessionId), read.value)
          return read.value
        }
        if (read.status === 'corrupt') console.error(`${logPrefix}: reading ${noun} file for session ${sessionId} failed:`, read.error)
      }
      const stored = (await memory.get(memoryKey(sessionId))) as R | undefined
      if (stored) return parse(stored)
      if (!migrateLegacy) return null
      const migrated = await migrateLegacy(sessionId)
      if (!migrated) return null
      await save(sessionId, migrated)
      return migrated
    },
    async remove(sessionId) {
      await memory.delete(memoryKey(sessionId))
      if (!files) return
      try {
        await files.remove(sessionId)
      } catch (err) {
        console.error(`${logPrefix}: removing ${noun} file for session ${sessionId} failed:`, err)
      }
    },
  }
}

// ---------------------------------------------------------------- goal matching

export interface GoalCandidate {
  id: string
  /** A short description of what the goal is for. */
  description: string
}

export interface GoalIdentityMatchResult {
  /** The candidate the message continues, or null (also on ambiguity). Always one of the candidates' ids. */
  matchedGoalId: string | null
  /** More than one candidate fits and the model could not pick: matchedGoalId is null then. */
  ambiguous: boolean
}

const EMPTY_MATCH: GoalIdentityMatchResult = { matchedGoalId: null, ambiguous: false }

const GOAL_MATCH_SCHEMA = {
  type: 'object',
  properties: { matchedGoalId: { type: ['string', 'null'] }, ambiguous: { type: 'boolean' } },
  required: ['matchedGoalId', 'ambiguous'],
}

/** The default question put to the model; a design can give its own text. */
export const GOAL_MATCH_PROMPT =
  'You match an incoming user message against a list of existing goal threads to decide whether ' +
  'the message continues one of them or is about something new. You are given "message" (the ' +
  'user\'s new request) and "candidates" (existing goal threads, each an "id" and a short ' +
  '"description" of what that goal is trying to accomplish). Decide whether the message is about ' +
  'the same underlying goal as exactly one candidate — not merely a similar topic or domain, but ' +
  'the same concrete objective a reasonable person would consider "the next step of the thing I ' +
  'already asked for," not just a related idea. If exactly one candidate matches, respond with ' +
  'that candidate\'s id in "matchedGoalId". If the message is unrelated to every candidate, ' +
  'respond with "matchedGoalId": null and "ambiguous": false. If it plausibly matches more than ' +
  'one candidate and you cannot confidently pick a single one, do not guess — respond with ' +
  '"matchedGoalId": null and "ambiguous": true. Respond with JSON only: {"matchedGoalId": ' +
  'string-or-null, "ambiguous": boolean}.'

/**
 * One model call, only when there is a candidate. A failed call, an unreadable answer, an id that is not a candidate and an
 * ambiguous answer all mean "no match": a missed match costs an extra thread, a wrong one puts work on the wrong goal.
 */
export async function matchGoalIdentity(
  message: string,
  candidates: GoalCandidate[],
  llmClient: ILLMClient,
  model?: string,
  onUsage?: (usage: TokenUsage) => void,
  system: string = GOAL_MATCH_PROMPT,
): Promise<GoalIdentityMatchResult> {
  if (candidates.length === 0) return EMPTY_MATCH
  return askModel<GoalIdentityMatchResult>({
    client: llmClient,
    system,
    input: { message, candidates },
    schema: GOAL_MATCH_SCHEMA,
    model,
    onUsage,
    read: (parsed) => {
      const raw = parsed as { matchedGoalId?: unknown; ambiguous?: unknown }
      const candidateIds = new Set(candidates.map((c) => c.id))
      const ambiguous = raw.ambiguous === true
      const rawMatchedGoalId = typeof raw.matchedGoalId === 'string' && candidateIds.has(raw.matchedGoalId) ? raw.matchedGoalId : null
      return { matchedGoalId: ambiguous ? null : rawMatchedGoalId, ambiguous }
    },
    onUnusable: { failClosed: () => EMPTY_MATCH },
  })
}

/**
 * Which goal a turn belongs to. The open threads (not DONE or ABANDONED) are the candidates; a match gives that thread focus, no
 * match or an ambiguous one starts a new thread, and with no candidate no model call is made. Returns the thread the turn's work
 * lands on and the record to save (null when nothing changed).
 */
export async function chooseGoalForMessage<R extends GoalGraphBase>(
  record: R,
  message: string,
  match: (message: string, candidates: GoalCandidate[]) => Promise<GoalIdentityMatchResult>,
  newThread: NewGoalThread<R>,
): Promise<{ threadId: string | undefined; record: R | null }> {
  const open = record.threads.filter((t) => t.status !== 'DONE' && t.status !== 'ABANDONED')
  if (open.length > 0) {
    const matched = await match(message, open.map((t) => ({ id: t.id, description: t.successCriteria })))
    if (matched.matchedGoalId) {
      const focused = focusThread(record, matched.matchedGoalId)
      return { threadId: matched.matchedGoalId, record: focused.switched ? focused.record : null }
    }
  }
  const started = startThread(record, message, newThread)
  return { threadId: started.activeThreadId ?? undefined, record: started.record }
}

// ---------------------------------------------------------------- steering

export type SteeringScope = 'SAME_TASK' | 'SAME_GOAL_NEW_TASK' | 'NEW_GOAL' | 'CANCEL_CURRENT'
export type SteeringUrgency = 'IMMEDIATE' | 'DEFERRED'

export interface SteeringDecision<R extends GoalGraphBase> {
  /** `note`: apply in the running turn. `later`: run as a follow-up turn. */
  to: 'note' | 'later'
  /** The record to save, when the message changed the goals. */
  record?: R
  /** The message cancels the running task (its replacement ask, if any, runs later). */
  cancelCurrent?: boolean
}

/**
 * What a message that arrives mid-task does to the goals. A correction or an urgent new step is a note; a new goal pauses the
 * current thread, makes a READY one (and gives it focus now when urgent and eligible) and runs later; a cancel abandons the
 * current thread and runs later; anything else waits.
 */
export function reconcileSteering<R extends GoalGraphBase>(record: R, message: string, scope: SteeringScope, urgency: SteeringUrgency, newThread: NewGoalThread<R>): SteeringDecision<R> {
  const active = getActiveThread(record)
  switch (scope) {
    case 'SAME_TASK':
      return { to: 'note' }
    case 'SAME_GOAL_NEW_TASK':
      return { to: urgency === 'IMMEDIATE' ? 'note' : 'later' }
    case 'NEW_GOAL': {
      const minted = mintConcurrentReadyThread(record, message, active?.id ?? null, newThread)
      const newId = minted.threads.find((t) => !record.threads.some((old) => old.id === t.id))?.id
      const updated = urgency === 'IMMEDIATE' && newId ? forceActivateThread(minted, newId).record : minted
      return { to: 'later', record: updated }
    }
    case 'CANCEL_CURRENT':
      return active ? { to: 'later', record: abandonThread(record, active.id), cancelCurrent: true } : { to: 'later', cancelCurrent: true }
  }
}
