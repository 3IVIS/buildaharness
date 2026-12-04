// The steps that every result of a turn shares, in their fixed order: the exchange written to the transcript and its facts checked, the plan's
// progress saved and traced, the run's task evidence landed on the goal thread (with next steps proposed once when the thread finishes), the
// pacing note of a plan pause, and the reason of an escalation. Shared part (parts.turn_results); the result shapes, the stores and the wording of
// a notice are the app's, reached through ports.
import type { TokenUsage } from '../llm-client'

export interface ExchangePorts<Cl, Layer, Contradiction> {
  appendMessage(sessionId: string, transcriptKey: string, role: 'user' | 'assistant', content: string): Promise<unknown>
  replyReady(sessionId: string, reply: string): void
  /** Checks the message's facts on entry; the contradictions it found. */
  recordFacts(sessionId: string, userMessage: string, classification: Cl, onUsage: ((usage: TokenUsage) => void) | undefined): Promise<{ contradictions: Contradiction[] }>
  /** The notice for what the layers and the entry check found, without repeating one already shown. */
  contradictionNotice(sessionId: string, layerActivity: Layer[], contradictions: Contradiction[]): Promise<string | undefined>
}

/**
 * Writes the user message and the reply to the transcript, tells the session the reply is ready, then checks the message's facts, and returns the
 * contradiction notice. The check runs before the notice is final, so no path that returns a result can drop the signal.
 */
export async function recordExchange<Cl, Layer, Contradiction>(
  ports: ExchangePorts<Cl, Layer, Contradiction>,
  input: { sessionId: string; transcriptKey: string; userMessage: string; reply: string; classification: Cl; layerActivity: Layer[]; onUsage?: (usage: TokenUsage) => void },
): Promise<string | undefined> {
  const { sessionId, transcriptKey, userMessage, reply, classification, layerActivity, onUsage } = input
  await ports.appendMessage(sessionId, transcriptKey, 'user', userMessage)
  await ports.appendMessage(sessionId, transcriptKey, 'assistant', reply)
  ports.replyReady(sessionId, reply)
  const { contradictions } = await ports.recordFacts(sessionId, userMessage, classification, onUsage)
  return ports.contradictionNotice(sessionId, layerActivity, contradictions)
}

export interface PlanProgressPorts<Plan, Tasks, Status> {
  /** Writes the run's task statuses onto the plan and summarises it. */
  save(sessionId: string, plan: Plan, tasks: Tasks, notes: Record<string, string> | undefined): Promise<{ plan: Plan; planStatus: Status & { completionPct: number } }>
  /** The plan's progress, for the trace. */
  planUpdated(plan: Plan, planStatus: Status & { completionPct: number }): void
}

/** Saves the plan's progress and traces it; only called for a turn that ends ok or pauses, so a crashed turn leaves the stored plan as it was. */
export async function savePlanProgress<Plan, Tasks, Status>(
  ports: PlanProgressPorts<Plan, Tasks, Status>,
  sessionId: string,
  plan: Plan,
  tasks: Tasks,
  notes: Record<string, string> | undefined,
): Promise<{ plan: Plan; planStatus: Status & { completionPct: number } }> {
  const saved = await ports.save(sessionId, plan, tasks, notes)
  ports.planUpdated(saved.plan, saved.planStatus)
  return saved
}

/** The reply and note of an intentional plan-pacing stop: what was already shown stays, with the question of whether to go on after it. */
export function pacingReply(reportedReply: string, next: { description: string } | undefined | null): { reply: string; pausedNote: string } {
  const pausedNote = next ? `Ready to continue with: ${next.description}? (reply to proceed)` : 'All plan steps have run — let me know if you want anything else.'
  return { reply: reportedReply.trim() ? `${reportedReply}\n\n${pausedNote}` : pausedNote, pausedNote }
}

/** The reason an escalation shows: the supervisor's question (with its choices), else the missing information, else the bare reason. */
export function escalationReason(blocker: { question?: string; options?: string[]; missing_info: string[]; reason: string }): string {
  const q = blocker.question
  if (!q) return blocker.missing_info.join('; ') || blocker.reason
  return blocker.options?.length ? `${q} (${blocker.options.join(' / ')})` : q
}

export interface GoalSyncPorts<Rec, Thread, TaskIn, Suggestion> {
  /** False when the app wired no store: every call is then a no-op. */
  enabled: boolean
  load(sessionId: string): Promise<Rec | null | undefined>
  empty(): Rec
  save(sessionId: string, record: Rec): Promise<unknown>
  /** The record with the run's tasks landed on the thread, looked up by id. */
  sync(record: Rec, threadId: string, tasks: TaskIn[]): Rec
  thread(record: Rec, threadId: string): Thread | undefined
  statusOf(thread: Thread): string
  /** Absent when next steps are off: nothing is proposed and no call is made. */
  proposeNextSteps?: (thread: Thread, onUsage: ((usage: TokenUsage) => void) | undefined, sessionId: string) => Promise<Suggestion[]>
  addSuggestions(record: Rec, threadId: string, suggestions: Suggestion[]): Rec
  /** The tasks of a thread as they stand, for finishing it. */
  threadTasks(record: Rec, threadId: string): (TaskIn & { status: string })[] | undefined
  /** What a failure of the no-throw entries reports. */
  failed(what: 'sync' | 'complete', err: unknown): void
}

/**
 * Lands a run's task evidence on the thread the turn resolved to, looked up by id so a thread the scheduler has since paused still gets the result
 * of a call that was already running. Next steps are proposed once, on the sync that carries the thread to DONE (a failure only means none).
 */
export async function syncGoalThreadEvidence<Rec, Thread, TaskIn, Suggestion>(
  ports: GoalSyncPorts<Rec, Thread, TaskIn, Suggestion>,
  sessionId: string,
  threadId: string | undefined,
  tasks: TaskIn[],
  onUsage?: (usage: TokenUsage) => void,
): Promise<void> {
  if (!threadId || !ports.enabled) return
  const goalGraph = (await ports.load(sessionId)) ?? ports.empty()
  let updated = ports.sync(goalGraph, threadId, tasks)
  const before = ports.thread(goalGraph, threadId)
  const after = ports.thread(updated, threadId)
  if (ports.proposeNextSteps && before && after && ports.statusOf(before) !== 'DONE' && ports.statusOf(after) === 'DONE') {
    try {
      updated = ports.addSuggestions(updated, threadId, await ports.proposeNextSteps(after, onUsage, sessionId))
    } catch {
      // best-effort: the thread is still correctly DONE
    }
  }
  await ports.save(sessionId, updated)
}

/** The sync for a turn paused at an approval: it never fails the turn. */
export async function syncGoalThreadSafely<Rec, Thread, TaskIn, Suggestion>(
  ports: GoalSyncPorts<Rec, Thread, TaskIn, Suggestion>,
  sessionId: string,
  threadId: string | undefined,
  tasks: TaskIn[],
  onUsage?: (usage: TokenUsage) => void,
): Promise<void> {
  try {
    await syncGoalThreadEvidence(ports, sessionId, threadId, tasks, onUsage)
  } catch (err) {
    ports.failed('sync', err)
  }
}

/** Marks every counted task of the thread complete (the staged actions it waited on were approved and applied); never fails the turn. */
export async function completeGoalThread<Rec, Thread, TaskIn, Suggestion>(
  ports: GoalSyncPorts<Rec, Thread, TaskIn, Suggestion>,
  sessionId: string,
  threadId: string | undefined,
  onUsage?: (usage: TokenUsage) => void,
): Promise<void> {
  if (!threadId || !ports.enabled) return
  try {
    const record = await ports.load(sessionId)
    const tasks = record ? ports.threadTasks(record, threadId) : undefined
    if (!tasks || tasks.length === 0) return
    await syncGoalThreadEvidence(ports, sessionId, threadId, tasks.map((t) => ({ ...t, status: 'COMPLETE' }) as TaskIn), onUsage)
  } catch (err) {
    ports.failed('complete', err)
  }
}
