// The bookkeeping a conversation needs besides its model calls: the transcript (with the search index written next to it, steering notes held
// until the reply, a fold before a turn), the rules the person set for the rest of the session, the notices already shown, what the session has
// cost against a ceiling, whether plan drafting is the session's exclusive mode, and the leftovers of a turn that died (a checkpoint and how many
// times its resume failed). All of it is kept in the memory store under keys by session id, so it survives a restart; the layout is the one Aielia
// writes. What a message looks like once stored, which messages are not stored, how a transcript is folded, what a ceiling says when reached and how
// a checkpoint is read are the app's and come in as options.
import type { ChatMessage } from '../llm-client'
import type { MemoryAdapter } from '../memory/adapter'
import { addTurnToSpend, EMPTY_SPEND_STATE, type SpendCapCheck, type SpendCapConfig, type SpendState } from '../spend'
import type { TokenUsage } from '../llm-client'
import { applyConstraintJudgements, mergeStandingConstraints } from './intent-classifier'
import { RESUME_ATTEMPT_CAP, resumeAttemptsKey } from './harness-turn'
import { backfillMessageIndex, indexMessage, searchIndexedMessages, TRANSCRIPT_PREFIX, type TranscriptHit, removeIndexedMessages, removeLatestIndexedMessages } from './transcript-index'

/** Plan drafting as the session's exclusive mode. `draftId` is a fresh token per entry so a stale one is never taken for the current one. */
export interface PlanModeState {
  active: boolean
  draftId: string
}

/** The key of the plan-mode record: per session, or per thread when the app scopes the lock to a thread. */
export const planModeKey = (sessionId: string, threadId?: string): string => (threadId ? `plan-mode:${sessionId}:${threadId}` : `plan-mode:${sessionId}`)
export const standingConstraintsKey = (sessionId: string): string => `standing-constraints:${sessionId}`
export const notifiedNoticesKey = (sessionId: string): string => `notified-contradictions:${sessionId}`
export const spendKey = (sessionId: string): string => `spend:${sessionId}`

/** What a left-behind run looks like to the store: enough to report on it and to delete it. */
export interface CheckpointLookup {
  load(runId: string): Promise<{ progress: { stepsUsed: number; nodeExecutionOrder: string[] } } | undefined>
  delete(runId: string): Promise<void>
}

export interface SessionStoreOptions {
  memory: MemoryAdapter
  /** The model the spend is priced by (read when a turn is recorded). */
  model?: () => string | undefined
  /** The ceiling, and how a reached ceiling is worded. No ceiling: nothing is ever refused, but spend is still recorded. */
  spend?: { config: SpendCapConfig | undefined; check: (state: SpendState, config: SpendCapConfig) => SpendCapCheck }
  /** A user message that is not a user turn (the automatic retry nudge) is not stored. */
  skipUserMessage?: (content: string) => boolean
  /** What an assistant message is stored as (for example with the system's record of actions appended). Default: the text as given. */
  assistantText?: (content: string, actionRecord: readonly string[]) => string
  /** Folds an older conversation. Default: no fold (the transcript is read as stored). */
  fold?: (transcript: ChatMessage[], summarize?: (older: ChatMessage[]) => Promise<string | null>) => Promise<{ transcript: ChatMessage[]; compacted: boolean }>
  /** The messages a fold is about to drop, if any (for a flush before it). */
  aboutToFold?: (transcript: ChatMessage[]) => ChatMessage[] | undefined
  /** Where a swallowed error is reported (an index that cannot be written, a failed search or backfill). Default: nothing. */
  onError?: (where: 'index' | 'search' | 'backfill', err: unknown, sessionId?: string) => void
  /** The checkpoints of runs that died, by run id `turn:<session>`. */
  checkpoints?: CheckpointLookup
}

export class SessionStore {
  private readonly memory: MemoryAdapter
  private readonly notified = new Map<string, Set<string>>()
  private readonly absorbedSteering = new Map<string, string[]>()
  /** Tail of the chain serialising `recordSpend`'s read-modify-write: two writers (a turn and a background reviewer) must not drop each other's cost. */
  private spendChain: Promise<unknown> = Promise.resolve()
  /** Called the moment a turn's final reply is stored, before the slower post-reply work. A throw is swallowed. */
  replyReadyHook?: (sessionId: string, reply: string) => void

  constructor(private readonly options: SessionStoreOptions) {
    this.memory = options.memory
  }

  // -- the rules set for the rest of the session ---------------------------------------------------------------------------------------------
  async getStandingConstraints(sessionId: string): Promise<string[]> {
    const stored = await this.memory.get(standingConstraintsKey(sessionId))
    return Array.isArray(stored) ? stored.filter((c): c is string => typeof c === 'string') : []
  }

  /** Drops the rules at these 1-based positions (as shown to the classifier); returns what remains. Writes only when something went. */
  async liftStandingConstraints(sessionId: string, positions: readonly number[]): Promise<string[]> {
    const current = await this.getStandingConstraints(sessionId)
    const remaining = current.filter((_, i) => !positions.includes(i + 1))
    if (remaining.length !== current.length) await this.memory.set(standingConstraintsKey(sessionId), remaining)
    return remaining
  }

  /** Adds rules stated this turn; returns the merged list (trimmed, no repeats, newest last, capped). */
  async recordStandingConstraints(sessionId: string, stated: readonly string[]): Promise<string[]> {
    const merged = mergeStandingConstraints(await this.getStandingConstraints(sessionId), stated)
    await this.memory.set(standingConstraintsKey(sessionId), merged)
    return merged
  }

  /** The list after one message (lifted rules go first, then the stated ones that last), written when it changed; `null` when nothing changed. */
  async applyStandingConstraints(sessionId: string, judged: { stated?: readonly string[]; lasting?: readonly number[]; lifted?: readonly number[] }): Promise<string[] | null> {
    const next = applyConstraintJudgements(await this.getStandingConstraints(sessionId), judged)
    if (next !== null) await this.memory.set(standingConstraintsKey(sessionId), next)
    return next
  }

  // -- notices already shown -----------------------------------------------------------------------------------------------------------------
  /** The notices already shown this session. Cached in the process and mirrored into the store, so a restart does not show an old conflict as new. */
  async getNotified(sessionId: string): Promise<Set<string>> {
    const cached = this.notified.get(sessionId)
    if (cached) return cached
    const persisted = ((await this.memory.get(notifiedNoticesKey(sessionId))) as string[] | undefined) ?? []
    const seen = new Set(persisted)
    this.notified.set(sessionId, seen)
    return seen
  }

  async recordNotified(sessionId: string, seen: Set<string>, value: string): Promise<void> {
    seen.add(value)
    await this.memory.set(notifiedNoticesKey(sessionId), [...seen])
  }

  /**
   * The first candidate not shown before this session, recorded as shown and returned; `undefined` when there is none. A blank candidate is
   * skipped. The `generic` notice carries no information beyond "something conflicts", so once anything was shown it is not shown again.
   */
  async firstUnseenNotice(sessionId: string, candidates: ReadonlyArray<string | undefined>, generic?: string): Promise<string | undefined> {
    const seen = await this.getNotified(sessionId)
    for (const notice of candidates) {
      if (!notice) continue
      if (seen.has(notice)) continue
      if (generic !== undefined && notice === generic && seen.size > 0) continue
      await this.recordNotified(sessionId, seen, notice)
      return notice
    }
    return undefined
  }

  // -- spend ---------------------------------------------------------------------------------------------------------------------------------
  /** Kept in the memory store, so the ceiling is cross-session, not only cross-turn. */
  async getSpendState(sessionId: string): Promise<SpendState> {
    return ((await this.memory.get(spendKey(sessionId))) as SpendState | undefined) ?? EMPTY_SPEND_STATE
  }

  /** Before a turn starts, never during one. Always allowed when no ceiling is set. */
  async checkSpendForTurn(sessionId: string): Promise<{ allowed: boolean; reason?: string }> {
    const spend = this.options.spend
    if (!spend?.config) return { allowed: true }
    return spend.check(await this.getSpendState(sessionId), spend.config)
  }

  /** Counts one finished turn. Always records, even with no ceiling set, so a ceiling set later counts the turns before it. */
  recordSpend(sessionId: string, usage: TokenUsage | undefined, options?: { completed?: boolean }): Promise<void> {
    const run = this.spendChain.then(() => this.recordSpendNow(sessionId, usage, options))
    this.spendChain = run.then(() => undefined, () => undefined)
    return run
  }

  private async recordSpendNow(sessionId: string, usage: TokenUsage | undefined, options?: { completed?: boolean }): Promise<void> {
    const state = await this.getSpendState(sessionId)
    await this.memory.set(spendKey(sessionId), addTurnToSpend(state, usage, { model: this.options.model?.() }, options))
  }

  // -- plan drafting as the session's exclusive mode -----------------------------------------------------------------------------------------
  /** `null` when plan mode was never entered, or was exited. */
  async getPlanModeState(sessionId: string, threadId?: string): Promise<PlanModeState | null> {
    return ((await this.memory.get(planModeKey(sessionId, threadId))) as PlanModeState | undefined) ?? null
  }

  async enterPlanMode(sessionId: string, threadId?: string): Promise<PlanModeState> {
    const state: PlanModeState = { active: true, draftId: crypto.randomUUID() }
    await this.memory.set(planModeKey(sessionId, threadId), state)
    return state
  }

  async exitPlanMode(sessionId: string, threadId?: string): Promise<void> {
    await this.memory.delete(planModeKey(sessionId, threadId))
  }

  // -- the transcript ------------------------------------------------------------------------------------------------------------------------
  async getTranscript(sessionId: string): Promise<ChatMessage[]> {
    return ((await this.memory.get(`${TRANSCRIPT_PREFIX}${sessionId}`)) as ChatMessage[] | undefined) ?? []
  }

  /** Reads the transcript for a live turn and folds it, writing the folded one back when something was folded. `flush` is told what is about to be dropped (a throw never blocks the fold). */
  async loadAndFoldTranscript(
    sessionId: string,
    summarize?: (older: ChatMessage[]) => Promise<string | null>,
    flush?: (older: ChatMessage[]) => Promise<unknown>,
  ): Promise<ChatMessage[]> {
    const key = `${TRANSCRIPT_PREFIX}${sessionId}`
    const raw = ((await this.memory.get(key)) as ChatMessage[] | undefined) ?? []
    if (flush && this.options.aboutToFold) {
      const about = this.options.aboutToFold(raw)
      if (about) {
        try {
          await flush(about)
        } catch {
          /* fail-open */
        }
      }
    }
    if (!this.options.fold) return raw
    const { transcript, compacted } = await this.options.fold(raw, summarize)
    if (compacted) await this.memory.set(key, transcript)
    return transcript
  }

  /** A message the person sent while a turn ran that the turn already took into account: held, and written just before the next assistant message. */
  recordAbsorbedSteering(sessionId: string, message: string): void {
    const held = this.absorbedSteering.get(sessionId) ?? []
    held.push(message)
    this.absorbedSteering.set(sessionId, held)
  }

  replyReady(sessionId: string, reply: string): void {
    try {
      this.replyReadyHook?.(sessionId, reply)
    } catch {
      // logging must never break a turn
    }
  }

  /**
   * Adds a message to the transcript and writes its search entry. Held steering notes are written first when the message is the assistant's.
   * A user message the app says is not a user turn is not stored. The index write is best effort.
   */
  async appendMessage(sessionId: string, transcriptKey: string, input: { role: 'user' | 'assistant'; content: string; actionRecord?: string[] }): Promise<void> {
    if (input.role === 'user' && this.options.skipUserMessage?.(input.content)) return
    const message: { role: 'user' | 'assistant'; content: string } =
      input.role === 'assistant' ? { role: 'assistant', content: this.options.assistantText ? this.options.assistantText(input.content, input.actionRecord ?? []) : input.content } : { role: 'user', content: input.content }
    if (message.role === 'assistant') {
      const held = this.absorbedSteering.get(sessionId)
      if (held?.length) {
        this.absorbedSteering.delete(sessionId)
        for (const content of held) await this.appendMessage(sessionId, transcriptKey, { role: 'user', content })
      }
    }
    await this.memory.set(transcriptKey, message satisfies ChatMessage, 'append')
    await indexMessage(this.memory, sessionId, message, { onError: (where, err) => this.options.onError?.(where, err, sessionId) })
  }

  /** A refused message as a settled pair, written together once the answer is known to be no. */
  async recordDeclined(sessionId: string, userMessage: string, reason: string): Promise<void> {
    const key = `${TRANSCRIPT_PREFIX}${sessionId}`
    await this.appendMessage(sessionId, key, { role: 'user', content: userMessage })
    await this.appendMessage(sessionId, key, { role: 'assistant', content: `(Declined — ${reason} No action was taken.)` })
  }

  /** Drops the last exchange: a finished turn's user message(s) and reply, or the trailing user message(s) of a turn paused for approval. */
  async undoLastTurn(sessionId: string): Promise<{ undone: boolean }> {
    const key = `${TRANSCRIPT_PREFIX}${sessionId}`
    const transcript = ((await this.memory.get(key)) as ChatMessage[] | undefined) ?? []
    if (transcript.length === 0) return { undone: false }
    let keep = transcript.length
    const endsWithReply = transcript[keep - 1]!.role === 'assistant'
    if (endsWithReply) keep -= 1
    const afterReply = keep
    while (keep > 0 && transcript[keep - 1]!.role === 'user') keep -= 1
    if (endsWithReply && keep === afterReply) keep = Math.max(0, keep - 1)
    await this.memory.set(key, transcript.slice(0, keep))
    await removeLatestIndexedMessages(this.memory, sessionId, transcript.slice(keep), { onError: (where, err) => this.options.onError?.(where, err, sessionId) })
    return { undone: true }
  }

  /** Makes search follow a conversation whose latest messages were swapped for others (another version of an exchange). The app writes the transcript. */
  async reindexReplaced(sessionId: string, removed: readonly ChatMessage[], added: readonly ChatMessage[]): Promise<void> {
    const onError = (where: 'index' | 'search' | 'backfill', err: unknown): void => this.options.onError?.(where, err, sessionId)
    await removeLatestIndexedMessages(this.memory, sessionId, removed, { onError })
    for (const m of added) {
      if ((m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string') await indexMessage(this.memory, sessionId, { role: m.role, content: m.content }, { onError })
    }
  }

  /** Ranked search over the message index, across every session. */
  searchTranscript(query: string, topK = 10): Promise<TranscriptHit[]> {
    return searchIndexedMessages(this.memory, query, topK, { onError: (where, err) => this.options.onError?.(where, err) })
  }

  /** Indexes the messages kept before the index existed, once per store. Not awaited by a turn. */
  backfillMessageIndex(): Promise<void> {
    return backfillMessageIndex(this.memory, { onError: (where, err) => this.options.onError?.(where, err) })
  }

  // -- ending a conversation, and the leftovers of a turn that died --------------------------------------------------------------------------
  /** The first half of ending a conversation: forget the held steering, the transcript and its search entries (a deleted conversation is not found). The app deletes its own per-session records, then calls `clearBookkeeping`. */
  async clearTranscript(sessionId: string): Promise<void> {
    this.absorbedSteering.delete(sessionId)
    await this.memory.delete(`${TRANSCRIPT_PREFIX}${sessionId}`)
    await removeIndexedMessages(this.memory, sessionId)
  }

  /** The second half: plan mode, the leftover checkpoint and its failure count, the notices already shown and the standing rules. */
  async clearBookkeeping(sessionId: string): Promise<void> {
    await this.exitPlanMode(sessionId)
    await this.options.checkpoints?.delete(`turn:${sessionId}`)
    await this.memory.delete(resumeAttemptsKey(sessionId))
    this.notified.delete(sessionId)
    await this.memory.delete(notifiedNoticesKey(sessionId))
    await this.memory.delete(standingConstraintsKey(sessionId))
  }

  /** Clears just the stuck checkpoint of a session and its failure count; the conversation stays. `cleared: false` when there was nothing to clear. */
  async clearCheckpoint(sessionId: string): Promise<{ cleared: boolean; stepsUsed?: number; currentNode?: string }> {
    const runId = `turn:${sessionId}`
    const checkpoint = await this.options.checkpoints?.load(runId)
    await this.memory.delete(resumeAttemptsKey(sessionId))
    if (!checkpoint) return { cleared: false }
    await this.options.checkpoints?.delete(runId)
    return { cleared: true, stepsUsed: checkpoint.progress.stepsUsed, currentNode: checkpoint.progress.nodeExecutionOrder.at(-1) }
  }

  /** Read-only: is a checkpoint left behind and how many times in a row did resuming it fail. */
  async getCheckpointStatus(sessionId: string): Promise<{ present: boolean; stepsUsed?: number; currentNode?: string; failedResumeAttempts: number }> {
    const checkpoint = await this.options.checkpoints?.load(`turn:${sessionId}`)
    const failedResumeAttempts = ((await this.memory.get(resumeAttemptsKey(sessionId))) as number | undefined) ?? 0
    return { present: checkpoint !== undefined, stepsUsed: checkpoint?.progress.stepsUsed, currentNode: checkpoint?.progress.nodeExecutionOrder.at(-1), failedResumeAttempts }
  }

  /** Whether any known session still has a checkpoint worth resuming (it has failed fewer than the cap). Sessions are found by their transcript keys. Throws on a store that cannot be read. */
  async anySessionResumable(): Promise<boolean> {
    const hits = await this.memory.search('', Number.MAX_SAFE_INTEGER, 0)
    for (const hit of hits) {
      if (typeof hit.key !== 'string' || !hit.key.startsWith(TRANSCRIPT_PREFIX)) continue
      const sessionId = hit.key.slice(TRANSCRIPT_PREFIX.length)
      const checkpoint = await this.options.checkpoints?.load(`turn:${sessionId}`)
      if (!checkpoint) continue
      const attempts = ((await this.memory.get(resumeAttemptsKey(sessionId))) as number | undefined) ?? 0
      if (attempts < RESUME_ATTEMPT_CAP) return true
    }
    return false
  }
}


/** A session store over `memory`, with the app's hooks (everything in `SessionStoreOptions` except the memory store itself). */
export function createSessionStore(memory: MemoryAdapter, options: Omit<SessionStoreOptions, 'memory'> = {}): SessionStore {
  return new SessionStore({ ...options, memory })
}
