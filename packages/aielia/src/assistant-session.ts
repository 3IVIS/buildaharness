import { withMemoryWriteLock } from './memory-write-lock.js'
import { withoutExchanges, type AskedMessage } from './forget-exchanges.js'
import { actionRecordSuffix, stripActionRecord } from './action-record.js'
import { deletePlanFiles } from './plan-store.js'
import { deleteGoalGraphRecord } from './goal-graph-store.js'
import {
  loadHarnessCheckpoint,
  deleteHarnessCheckpoint,
  type CheckpointStore,
  type LayerActivityEvent,
  type ExternalContradictionInput,
} from '@buildaharness/harness'
import { SessionStore, RESUME_ATTEMPT_CAP, resumeAttemptsKey } from '@buildaharness/runtime'
import type { MemoryAdapter, ChatMessage, TokenUsage, FsBackend, SessionPort, PlanModeState, IndexedMessage, TranscriptHit } from '@buildaharness/runtime'
import { compactTranscript, compactTranscriptSemantic, messagesAboutToBeCompacted } from '@buildaharness/runtime'
import {
  stagePendingAction,
  sweepAbandonedPendingActions,
  type FileToolsContext,
} from './file-tools.js'
import {
  listUndoLogEntries as listUndoLogEntriesFromStore,
  loadUndoLogEntry,
  buildRevertPlan,
  type UndoLogEntry,
} from './action-snapshot.js'
import type { ShellToolsContext } from './shell-tools.js'
import type { ActionToolsContext } from './action-tools.js'
import { checkSpendCap, type SpendCapConfig, type SpendState } from './spend-cap.js'
import { AUDIT_NUDGE_PREFIX } from './reply-audit.js'
import { exchangeVersionsKey } from './exchange-versions.js'

// The session bookkeeping (transcript and its search index, standing rules, notices shown, spend, plan mode, checkpoints) is the shared
// `SessionStore` part (@buildaharness/runtime, src/parts/session-store.ts); this class is the app's facade over it and keeps what is the
// app's own: the notice text, the per-session records it deletes on /new, the staged-file sweep and the undo log.
export type { PlanModeState, IndexedMessage }
export { RESUME_ATTEMPT_CAP, resumeAttemptsKey }
/** One ranked `/search` result — an `IndexedMessage` plus the graduated relevance score the store gave it. */
export type TranscriptSearchHit = TranscriptHit

// The Contradiction layer (harness-runtime.ts's reportLayer('contradiction', true, ...)) already
// phrases its reason as a direct, human-readable message ("Heads up — this seems to conflict with
// something you told me earlier: ...") — that message only ever reached the user if they happened
// to run /why, never the actual reply, even though the layer had already done the work of
// detecting a genuine identity/fact conflict a personal assistant tracking facts about its user
// should clearly flag proactively. Returned as its own field (not concatenated into `reply`)
// because `reply`'s text is often already on screen by the time this runs.
//
// The always-on lexical Contradiction layer (harness-runtime.ts's detectContradictions,
// packages/harness) has no id-stripping guard of its own — its raw description templates embed
// internal belief ids like "fact-respond-1-3" directly, and nothing between there and the user
// ever sanitizes them. The template itself lives in packages/harness, out of this package's
// scope, so this is a defense-in-depth backstop: recognize the specific raw-id-shaped token these
// templates produce and fall back to a generic but still-useful notice instead of ever showing
// leaked internals.
const RAW_BELIEF_ID_PATTERN = /\b(?:fact|belief)-[\w-]+-\d+(?:-\d+)?\b/

// Exported as its own constant (not just an inline literal in findContradictionNotice) so
// dedupedContradictionNotice can recognize this exact fallback and treat it specially — see its
// doc comment for why a content-free repeat of this one is suppressed once anything's already
// been shown, even though it isn't textually identical to a prior, more specific notice.
const GENERIC_CONTRADICTION_NOTICE = 'Heads up — this seems to conflict with something you told me earlier.'

function findContradictionNotice(layerActivity: LayerActivityEvent[]): string | undefined {
  const reason = layerActivity.find((e) => e.layer === 'contradiction' && e.fired)?.reason
  if (reason === undefined) return undefined
  return RAW_BELIEF_ID_PATTERN.test(reason) ? GENERIC_CONTRADICTION_NOTICE : reason
}

/**
 * Owns session/transcript/checkpoint/spend/undo bookkeeping — the "everyday persistence" half of
 * PersonalAssistant, split out in Phase 4d of the architecture remediation plan. `fileTools`/
 * `shellTools` are the same shared option objects AgentLoop also holds (needed here for the
 * shell-result-cache clear in clearSession, and the workspace lookup in undo/sweep) — not a
 * duplication, just two collaborators independently needing the same read-only context.
 */
/** Where the goal tree from before each recent message is kept, for `/undo`. */
export const goalSnapshotsKey = (sessionId: string): string => `goal-snapshots:${sessionId}`

export class AssistantSession {
  private readonly store: SessionStore

  constructor(
    private readonly memory: MemoryAdapter,
    checkpointStore: CheckpointStore,
    spendCap: SpendCapConfig | undefined,
    model: () => string | undefined,
    private readonly fileTools: FileToolsContext | undefined,
    private readonly shellTools: ShellToolsContext | undefined,
    private readonly actionTools: ActionToolsContext | undefined,
    /** Spending is counted under this key instead of the conversation's when set. */
    private readonly spendScope?: string,
  ) {
    this.store = new SessionStore({
      memory,
      model,
      spend: { config: spendCap, check: checkSpendCap },
      // The automatic reply-check nudge drives a retry turn but is not a user turn: stored, it showed up in /export and Search and the
      // model later quoted it back as the user's last message. The retry's reply is still stored as the assistant's.
      skipUserMessage: (content) => content.startsWith(AUDIT_NUDGE_PREFIX),
      // The action record is the system's, built from `actionRecord` (what really ran); a marker inside model-written
      // text is an imitation and is dropped (see action-record.ts).
      assistantText: (content, actionRecord) => stripActionRecord(content) + actionRecordSuffix([...actionRecord]),
      fold: async (transcript, summarize) => (summarize ? compactTranscriptSemantic(transcript, summarize) : compactTranscript(transcript)),
      aboutToFold: (transcript) => messagesAboutToBeCompacted(transcript) ?? undefined,
      onError: (where, err, sessionId) => {
        if (where === 'index') console.error(`[message-index] failed to index a transcript message for session "${sessionId}":`, err)
        else if (where === 'search') console.error('[search] memory search failed:', err)
        else console.error('[message-index] backfill failed:', err)
      },
      checkpoints: { load: (runId) => loadHarnessCheckpoint(checkpointStore, runId), delete: (runId) => deleteHarnessCheckpoint(checkpointStore, runId) },
    })
  }

  /**
   * Called by ResponseService the moment a turn's final reply is stored, before the slower post-reply work
   * (fact recording, goal evidence, grounding check) that still has to finish inside the turn. The assistant uses it
   * to put the reply in the activity log right away (benchmark issue N2).
   */
  get replyReadyHook(): ((sessionId: string, reply: string) => void) | undefined {
    return this.store.replyReadyHook
  }
  set replyReadyHook(hook: ((sessionId: string, reply: string) => void) | undefined) {
    this.store.replyReadyHook = hook
  }
  replyReady(sessionId: string, reply: string): void {
    this.store.replyReady(sessionId, reply)
  }

  /** This session store as the shared SessionPort the stages of a turn talk to. */
  asPort(): SessionPort {
    return {
      appendMessage: (sessionId, key, message) => this.appendTranscriptMessage(sessionId, key, message),
      planModeActive: async (sessionId, threadId) => (await this.getPlanModeState(sessionId, threadId))?.active === true,
      enterPlanMode: (sessionId, threadId) => this.enterPlanMode(sessionId, threadId),
      exitPlanMode: (sessionId, threadId) => this.exitPlanMode(sessionId, threadId),
      standingConstraints: (sessionId) => this.getStandingConstraints(sessionId),
      recordConstraints: (sessionId, stated) => this.recordStandingConstraints(sessionId, stated),
      liftConstraints: (sessionId, positions) => this.liftStandingConstraints(sessionId, positions),
    }
  }

  /** Constraints the user stated earlier in this session ("Do not use tabs") — they govern later turns too. */
  getStandingConstraints(sessionId: string): Promise<string[]> {
    return this.store.getStandingConstraints(sessionId)
  }

  /** Drops the standing constraints at these 1-based positions (as shown to the classifier); returns what remains. */
  liftStandingConstraints(sessionId: string, positions: readonly number[]): Promise<string[]> {
    return this.store.liftStandingConstraints(sessionId, positions)
  }

  /** Adds constraints stated this turn to the session's standing list; returns the merged list. */
  recordStandingConstraints(sessionId: string, stated: readonly string[]): Promise<string[]> {
    return this.store.recordStandingConstraints(sessionId, stated)
  }

  /** The notices already shown this session — cached in the process and mirrored into the store, so the dedup survives a restart; `/new` clears it via clearSession. */
  getNotifiedContradictions(sessionId: string): Promise<Set<string>> {
    return this.store.getNotified(sessionId)
  }

  recordNotifiedContradiction(sessionId: string, seen: Set<string>, value: string): Promise<void> {
    return this.store.recordNotified(sessionId, seen, value)
  }

  /** findContradictionNotice's own text, deduped once per session — see findContradictionNotice's doc comment for why this exists: without it, the always-on
   * lexical Contradiction layer re-fires the identical notice on every subsequent non-trivial
   * turn, since the WorldModel it runs against is rebuilt fresh (re-seeded from all known facts)
   * each turn with no memory of its own that this exact conflict was already surfaced. */
  dedupedContradictionNotice(
    sessionId: string,
    layerActivity: LayerActivityEvent[],
    // Phase 3 of the internal plan —
    // memory-service.ts's recordFacts()'s entry-time consistency check runs earlier and
    // separately from the harness's own layerActivity-derived Contradiction layer, but its
    // findings need the exact same path to the user: deduped through this same
    // notified set, not a second parallel notice mechanism.
    extraContradictions: ExternalContradictionInput[] = [],
  ): Promise<string | undefined> {
    const candidates = [
      findContradictionNotice(layerActivity),
      ...extraContradictions.map((c) => c.description).filter((d) => d.trim().length > 0),
    ]
    // The generic fallback carries no information beyond "something conflicts", so once the user has already seen ANY contradiction notice
    // this session, a content-free repeat of it adds nothing: the store holds it back instead of recording/showing it.
    return this.store.firstUnseenNotice(sessionId, candidates, GENERIC_CONTRADICTION_NOTICE)
  }

  /** Persisted alongside transcript/facts/plan (this.memory) — survives a process restart, so the ceiling is genuinely cross-session, not just cross-turn within one process lifetime. */
  getSpendState(sessionId: string): Promise<SpendState> {
    return this.store.getSpendState(this.spendScope ?? sessionId)
  }

  /**
   * Pre-turn spend-cap check — a no-op (`{ allowed: true }`) whenever no cap is configured. Only
   * ever checked before a turn starts, never mid-turn (see spend-cap.ts's checkSpendCap doc
   * comment) — `turn()` skips this entirely for a pendingActionId continuation, since that's a
   * resumption of a turn that already passed this check when it first started.
   */
  checkSpendCapForTurn(sessionId: string): Promise<{ allowed: boolean; reason?: string }> {
    return this.store.checkSpendForTurn(this.spendScope ?? sessionId)
  }

  /**
   * Called once per successfully completed ('ok') turn — counts turns, not raw internal LLM
   * calls (see SpendCapConfig's doc comment for why); with `completed: false`, for a turn that ended otherwise, only its cost and tokens are added. Always records, even when no cap is currently configured, so the ledger reflects true
   * cumulative spend whether or not a cap exists yet. Serialised: the background memory reviewer records spend while a turn does, and the
   * later write used to drop the other's cost.
   */
  recordSpend(sessionId: string, usage: TokenUsage | undefined, options?: { completed?: boolean }): Promise<void> {
    return this.store.recordSpend(this.spendScope ?? sessionId, usage, options)
  }

  /** Read-only — null means plan mode has never been entered (or was already exited/cancelled) for this session (or this `threadId`, once Phase 5's per-thread rescoping applies). */
  getPlanModeState(sessionId: string, threadId?: string): Promise<PlanModeState | null> {
    return this.store.getPlanModeState(sessionId, threadId)
  }

  /**
   * The one place `planMode.active` ever flips true — a fresh `draftId` per entry, even if a
   * prior drafting session was cancelled without ever reaching approval, so a stale draftId can
   * never be mistaken for the current one.
   */
  enterPlanMode(sessionId: string, threadId?: string): Promise<PlanModeState> {
    return this.store.enterPlanMode(sessionId, threadId)
  }

  /** Clears `planMode.active` — the only two designed callers are an explicit cancel phrase (PlanDraftingService) and P2's future approval resolution. */
  exitPlanMode(sessionId: string, threadId?: string): Promise<void> {
    return this.store.exitPlanMode(sessionId, threadId)
  }

  /** The session's conversation transcript, oldest first — same array `turn()` reads/appends to. Used by `/export`. */
  getTranscript(sessionId: string): Promise<ChatMessage[]> {
    return this.store.getTranscript(sessionId)
  }

  /**
   * Reads `sessionId`'s transcript and folds it (transcript-compaction.ts), persisting the compacted array back when compaction actually
   * collapsed anything. Kept on AssistantSession so this remains the one place that reads `transcript:${sessionId}` for a live turn.
   * `summarize` (AUDIT_SEMANTIC_COMPACTION) summarizes the older messages instead of truncating them; `flush` (AUDIT_EPISODIC_DIGEST) is called
   * with exactly the messages about to be dropped, before they are (M3 pre-compaction flush) — fail-open: a throw never blocks compaction.
   */
  loadAndCompactTranscript(
    sessionId: string,
    summarize?: (older: ChatMessage[]) => Promise<string | null>,
    flush?: (older: ChatMessage[]) => Promise<unknown>,
  ): Promise<ChatMessage[]> {
    return this.store.loadAndFoldTranscript(sessionId, summarize, flush)
  }

  /**
   * A message the user sent while a turn was running that the turn's model call already took into account
   * (a mid-turn steering note). It belongs in the conversation as its own user message, in order: held and written just before the next
   * assistant message, i.e. after the running turn's own user message and before the reply it shaped.
   */
  recordAbsorbedSteering(sessionId: string, message: string): void {
    this.store.recordAbsorbedSteering(sessionId, message)
  }

  /**
   * Appends `message` to `transcriptKey`'s array — every site goes through here, so a per-message search index entry
   * (transcript-msg:<sessionId>:<n>) is always written alongside it, with no call site able to forget. The index write is best-effort:
   * caught and logged, never thrown.
   */
  appendTranscriptMessage(
    sessionId: string,
    transcriptKey: string,
    input: { role: 'user' | 'assistant'; content: string; actionRecord?: string[] },
  ): Promise<void> {
    return this.store.appendMessage(sessionId, transcriptKey, input)
  }

  /**
   * One-off, idempotent backfill for installs that already had transcript history before the message index existed (guarded by a version
   * key so it only does real work once per install). Run fire-and-forget from PersonalAssistant's constructor, never awaited by a turn.
   */
  backfillMessageIndex(): Promise<void> {
    return this.store.backfillMessageIndex()
  }

  /**
   * Prunes stale `.pending-actions/` records on startup. A leftover record is harmless (never
   * applied without a matching id) but unbounded, so this keeps the directory from growing
   * forever across crashed/abandoned turns.
   *
   * Safety-first, not per-record: `stagePendingAction`'s records carry no `sessionId` (the id is a
   * random UUID, unrelated to any session — see file-tools.ts), so there is no direct way to tie
   * one staged record to one session's checkpoint. Rather than sweep blind, this skips the sweep
   * entirely for this startup if ANY known session still has a checkpoint eligible for resume
   * (`SessionStore.anySessionResumable`).
   */
  async sweepAbandonedPendingActionsOnStartup(): Promise<void> {
    try {
      const workspace = this.undoWorkspace()
      if (!workspace) return
      if (await this.store.anySessionResumable()) return // still resumable — skip the sweep entirely this startup
      await sweepAbandonedPendingActions(workspace.backend, workspace.workspaceRoot)
    } catch (err) {
      console.error('[pending-actions] sweep failed:', err)
    }
  }

  /**
   * Records a message-level risk-gate decline (the `needs_approval` branch with no `pendingActionId`) as a resolved, paired exchange, once
   * the caller (cli.ts) knows the final answer was "no": both the user message and a "declined" reply are appended together, only after the
   * decline is already final — there is never a dangling, un-replied-to turn a later tool-enabled call could mistake for a live request.
   */
  recordDeclinedRequest(sessionId: string, userMessage: string, reason: string): Promise<void> {
    return this.store.recordDeclined(sessionId, userMessage, reason)
  }

  /**
   * Ends the current conversation: deletes the transcript, extracted facts, any active plan for
   * this session, and the shell-result cache (see file-tools.ts's shell-result-cache doc comment
   * — a fresh conversation shouldn't silently answer from a previous, unrelated conversation's
   * shell results), plus a leftover in-flight-turn checkpoint if one exists (from an abandoned
   * turn that never reached its normal cleanup). Deliberately leaves
   * `experienceStore`/`reminderStore`/DURABLE_FACTS_KEY untouched — those are durable,
   * cross-conversation learning, not per-conversation scratch state (see the README's "Three
   * things live outside a single harness run" section).
   */
  async clearSession(sessionId: string): Promise<void> {
    await this.store.clearTranscript(sessionId)
    // Under the memory write lock, so a fact write already in progress cannot put the list back afterwards.
    await withMemoryWriteLock(() => this.memory.delete(`facts:${sessionId}`))
    await this.memory.delete(`plan:${sessionId}`)
    await this.memory.delete(`pending-approval:${sessionId}`)
    // Unanswered questions keep the message and a draft reply beside the transcript; they go with it.
    const asked = (await this.memory.get(`pending-question:${sessionId}`)) as { pendingClarificationId?: string } | null | undefined
    const planAsk = (await this.memory.get(`plan-ask-session:${sessionId}`)) as string | null | undefined
    if (asked?.pendingClarificationId) await this.memory.delete(`ask-pending:${asked.pendingClarificationId}`)
    if (planAsk) await this.memory.delete(`plan-ask-pending:${planAsk}`)
    for (const key of ['pending-question', 'plan-ask-session', 'turn-reminders']) await this.memory.delete(`${key}:${sessionId}`)
    await this.memory.delete(exchangeVersionsKey(sessionId))
    await this.memory.delete(goalSnapshotsKey(sessionId))
    const planFs = this.undoWorkspace()
    if (planFs) await deletePlanFiles(planFs, sessionId)
    await deleteGoalGraphRecord(this.memory, sessionId, planFs)
    await this.store.clearBookkeeping(sessionId)
  }

  /**
   * Scoped recovery for a stuck harness checkpoint: clears just `turn:${sessionId}`'s checkpoint
   * (and its resume-attempt count) without touching transcript/facts/plan — unlike clearSession
   * (`/clear`/`/new`), which wipes the whole conversation. Returns `{ cleared: false }` when there
   * was nothing to clear, so a caller can report "nothing stuck" instead of a false "cleared".
   */
  clearCheckpoint(sessionId: string): Promise<{ cleared: boolean; stepsUsed?: number; currentNode?: string }> {
    return this.store.clearCheckpoint(sessionId)
  }

  /**
   * Read-only counterpart to clearCheckpoint — reports whether `sessionId` has a checkpoint left
   * behind by a prior turn and how many times in a row it has already failed to resume, without
   * clearing anything. Lets a caller (cli.ts's `/checkpoint`) inspect before deciding whether to clear.
   */
  getCheckpointStatus(sessionId: string): Promise<{ present: boolean; stepsUsed?: number; currentNode?: string; failedResumeAttempts: number }> {
    return this.store.getCheckpointStatus(sessionId)
  }

  /**
   * Removes the most recent exchange from conversation history — a completed turn drops its
   * user message and assistant reply (2 entries); a turn that ended in `needs_approval` before
   * any reply was appended drops just the pending user message (1 entry). Only affects what the
   * model remembers: a real `write_file`/`run_shell_command` effect from the undone turn is not
   * reversed. Returns `{ undone: false }` on an empty transcript instead of throwing.
   */
  async undoLastTurn(sessionId: string): Promise<{ undone: boolean }> {
    // Versions belong to the exchange that goes.
    await this.memory.delete(exchangeVersionsKey(sessionId))
    return this.store.undoLastTurn(sessionId)
  }

  /** Takes exchanges out of the middle of the conversation (and out of its search index): what was said about something since deleted. `'all'` empties it. */
  async forgetExchanges(sessionId: string, asked: readonly AskedMessage[] | 'all'): Promise<void> {
    const transcript = await this.getTranscript(sessionId)
    const kept = asked === 'all' ? [] : withoutExchanges(transcript, asked)
    if (kept.length === transcript.length) return
    await this.memory.delete(exchangeVersionsKey(sessionId))
    await this.memory.set(`transcript:${sessionId}`, kept)
    await this.store.reindexReplaced(sessionId, transcript, kept)
  }

  /** Search follows a switch between versions of the latest exchange. */
  reindexReplaced(sessionId: string, removed: readonly ChatMessage[], added: readonly ChatMessage[]): Promise<void> {
    return this.store.reindexReplaced(sessionId, removed, added)
  }

  /** The workspace backend/root a staged write/shell/revert action lives under — `undefined` when neither fileTools nor shellTools is configured (e.g. a webTools-only assistant). Public: also used by ActionApprovalService for the same lookup. */
  undoWorkspace(): { backend: FsBackend; workspaceRoot: string } | undefined {
    const backend = this.fileTools?.backend ?? this.shellTools?.backend ?? this.actionTools?.backend
    const workspaceRoot = this.fileTools?.workspaceRoot ?? this.shellTools?.workspaceRoot ?? this.actionTools?.workspaceRoot
    return backend && workspaceRoot ? { backend, workspaceRoot } : undefined
  }

  /** Real filesystem effects still on record as revertible, newest first — bounded by action-snapshot.ts's UNDO_LOG_MAX_ENTRIES retention cap. Backs `/undo-action` with no argument. Distinct from `/undo` (undoLastTurn above), which only forgets conversation history — see README's /undo-action section for the naming distinction. */
  async listUndoLogEntries(): Promise<UndoLogEntry[]> {
    const workspace = this.undoWorkspace()
    if (!workspace) return []
    return listUndoLogEntriesFromStore(workspace.backend, workspace.workspaceRoot)
  }

  /**
   * Stages a revert of undo-log entry `id` as its own approval-gated `PendingActionPayload` —
   * reusing the exact same staging/approval machinery write_file/run_shell_command already use,
   * rather than a new confirmation concept. Approve/decline it the same way any other staged
   * action resolves: `turn('', { sessionId, approved, pendingActionId })`.
   */
  async stageUndoAction(id: string): Promise<{ status: 'staged'; pendingActionId: string; reason: string } | { status: 'error'; message: string }> {
    const workspace = this.undoWorkspace()
    if (!workspace) return { status: 'error', message: 'No workspace configured — file/shell tools are not enabled.' }
    const { backend, workspaceRoot } = workspace

    const entry = await loadUndoLogEntry(backend, workspaceRoot, id)
    if (!entry) return { status: 'error', message: `No undo-log entry with id "${id}". Use the full id shown by /undo-action with no argument (a list position does not work).` }
    if (!entry.undoable) return { status: 'error', message: `Entry "${id}" cannot be reverted: ${entry.reason}` }

    const plan = buildRevertPlan(entry)
    if (!plan) return { status: 'error', message: `Entry "${id}" cannot be reverted.` }
    if (plan.restore.length === 0 && plan.remove.length === 0) {
      return { status: 'error', message: `Entry "${id}" made no filesystem changes to revert.` }
    }

    const { id: pendingActionId } = await stagePendingAction(backend, workspaceRoot, {
      kind: 'revert',
      revertedEntryId: id,
      restore: plan.restore,
      remove: plan.remove,
    })

    const parts: string[] = []
    if (plan.restore.length > 0) parts.push(`restore ${plan.restore.map((r) => `"${r.path}"`).join(', ')}`)
    if (plan.remove.length > 0) parts.push(`remove ${plan.remove.map((p) => `"${p}"`).join(', ')}`)
    const reason = `Reverting ${entry.kind === 'write' ? `write to "${entry.path}"` : `\`${entry.command}\``} — will ${parts.join(' and ')}.`

    return { status: 'staged', pendingActionId, reason }
  }

  /**
   * Ranked search over the per-message index, not the whole session transcript — a hit resolves to the one exchange that matched. Deliberately
   * not scoped to a single sessionId: this is a single local install's memory namespace, and "what did I tell you about my dentist
   * appointment" should find it regardless of which session it was said in. Read-only: never an LLM call, never a network request, never a
   * mutation; a store that fails gives no results (fail-open, like the other `memory.search()` call sites). Used by `/search`.
   */
  searchTranscript(query: string, topK = 10): Promise<TranscriptSearchHit[]> {
    return this.store.searchTranscript(query, topK)
  }
}
