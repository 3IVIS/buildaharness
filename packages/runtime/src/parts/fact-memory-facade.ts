// The public face of a fact-memory service: what an app's memory class would otherwise repeat as one-line methods over the shared
// service (`FactMemoryService`), the event and audit wiring (`FactMemoryWiring`) and the session-edge digests (`FactSessionDigests`).
// An app's class extends this, supplies its own types as type arguments, builds the three parts from its ports and hands them to
// `bindFactMemory` once. What stays in the app's class: the constructor and its ports, the single durable commit point and the audit
// funnel (a structural test pins both to one place in the app's text, so the durable key has exactly one writer), the on/off switch,
// the typed `submitCandidate`, and the snapshots that read the app's own experience store. Shared part (parts.fact_memory_facade).
import type { TokenUsage, ChatMessage } from '../llm-client'
import type { FactRepository } from './fact-memory-store'
import type { EventFilter, EventSink, MemoryEvent } from './fact-memory-events'
import type { FactEventTransaction, FactMemoryWiring, FactSessionDigests } from './fact-memory-wiring'
import type { FactMemoryService, ServiceFact, ServicePending, FactMemoryStatus, FactInjection, PendingConfirmation, StageReviewerResult, ConsolidationRunResult } from './fact-memory-service'
import { withholdForgotten, type AuditEntryOf } from './fact-memory-core'
import { summarizeMemory, type ExperienceListsShape } from './fact-memory-service'
import type { SessionDigest } from './fact-memory-digest'

export interface FactMemoryFacadeParts<F extends ServiceFact, S, C extends { beliefIds: string[]; description?: string }, K extends { existingId: string }, Tx extends FactEventTransaction, Op extends string, Dg extends { forget(id?: string): Promise<number> }> {
  core: FactMemoryService<F, S, C, K, Tx>
  wiring: FactMemoryWiring<F, Op, Tx>
  digests: FactSessionDigests<F, Dg>
  /** Reads outside a transaction (the stored lists of proposals and the archive). */
  repo: FactRepository
  keys: { durable: string; proposals: string; archive: string; retired?: string }
  /** The app's read-back rule for a stored fact. */
  migrate(fact: F): F
  /** The ports the read-only snapshots (`memorySummary`, `memoryExport`, `listArchive`) need; without them those throw. */
  snapshots?: FactMemorySnapshotPorts
}

/** What the snapshots read besides the fact lists: the reminders, the experience store's data, the preview cut, the clock and the governance state. */
export interface FactMemorySnapshotPorts {
  reminders(): Promise<unknown[]>
  experience(): ExperienceListsShape<unknown, unknown, unknown> & object
  previewLimit: number
  clock(): string
  writeMode(): unknown
  isMemoryOff(): Promise<boolean>
}

export class FactMemoryFacade<
  F extends ServiceFact, S, C extends { beliefIds: string[]; description?: string }, K extends { existingId: string }, Tx extends FactEventTransaction,
  Op extends string, Dg extends { forget(id?: string): Promise<number> }, P = ServicePending<F>, Prop = unknown,
> {
  private parts?: FactMemoryFacadeParts<F, S, C, K, Tx, Op, Dg>

  /** Called once by the app's constructor, after it has built the three parts. */
  protected bindFactMemory(parts: FactMemoryFacadeParts<F, S, C, K, Tx, Op, Dg>): void {
    this.parts = parts
  }

  protected get core(): FactMemoryService<F, S, C, K, Tx> { return this.p.core }
  protected get wiring(): FactMemoryWiring<F, Op, Tx> { return this.p.wiring }
  private get p(): FactMemoryFacadeParts<F, S, C, K, Tx, Op, Dg> {
    if (!this.parts) throw new Error('fact memory is not bound')
    return this.parts
  }

  /** Number of in-scope facts the last budgeted render could not show. */
  get lastDroppedCount(): number { return this.core.lastDroppedCount }
  set lastDroppedCount(n: number) { this.core.lastDroppedCount = n }
  /** Incremented whenever recordFacts() or stageReviewerOps() changes any memory store; a post-turn trigger compares it before and after a turn. */
  get writeCount(): number { return this.core.writeCount }
  set writeCount(n: number) { this.core.writeCount = n }

  /** The facts block most recently injected into a prompt (what a post-turn reviewer must strip from its input). */
  getInjectedBlock(): string { return this.core.lastInjectedBlock }

  /** What the most recent turn's facts block contained (undefined before the first turn). Set only by the turn path, never by read-only views. */
  getLastInjection(): FactInjection | undefined { return this.core.lastInjection }

  /** Keys of the live durable facts with their text, newest first, capped; empty when keyed supersession is off. */
  async getKnownFactKeys(limit = 30): Promise<{ key: string; text: string }[]> {
    return this.core.knownKeys(await this.getDurableFacts(), limit)
  }

  /** Durable facts in stored order. */
  async getDurableFacts(): Promise<F[]> {
    return (await this.p.repo.list<F>(this.p.keys.durable)).map((f) => this.p.migrate(f))
  }

  /** Stages the post-turn reviewer's operations: nothing reaches durable memory except through the governance route. */
  async stageReviewerOps(sessionId: string, ops: Parameters<FactMemoryService<F, S, C, K, Tx>['stageReviewerOps']>[1], durableSnapshot: readonly F[], signal?: AbortSignal): Promise<StageReviewerResult> {
    return this.core.stageReviewerOps(sessionId, ops, durableSnapshot, signal)
  }

  /** Extra destinations for events; each receives every event, whether or not the stored log is on. */
  addEventSink(sink: EventSink): void { this.wiring.addEventSink(sink) }

  /** The newest transition events, optionally for one fact id or attribute key. */
  async getEvents(limit = 50, filter: EventFilter = {}): Promise<MemoryEvent[]> { return this.wiring.getEvents<MemoryEvent>(limit, filter) }

  /** The newest audit entries, newest last. */
  async getAuditLog(limit = 20): Promise<AuditEntryOf<F, Op>[]> { return this.wiring.getAuditLog(limit) }

  /** Restores the pre-image of one audit entry exactly, then appends an `undo` entry. */
  async undoAudit(seq: number, sessionId = 'undo'): Promise<{ ok: boolean; message: string }> { return this.core.undoAudit(seq, sessionId) }

  /** Durable + session facts for `sessionId`, plus the ready-to-splice system-prompt block. */
  async loadFacts(sessionId: string, opts: { record?: boolean } = {}): Promise<{ facts: F[]; factsBlock: string; knownFactKeys: { key: string; text: string }[] }> {
    return this.core.loadFacts(sessionId, opts)
  }

  /** Removes the nth entry (durable first) from whichever store(s) hold it; `erase` also scrubs the audit log. */
  async forgetFact(index: number, sessionId: string, erase = false): Promise<F | undefined> { return this.core.forgetFact(index, sessionId, erase) }

  /** Captures this turn's facts; callers must fold the returned contradictions into the turn's notice before it is finalized. */
  async recordFacts(sessionId: string, userMessage: string, statedFacts: S[], onUsage?: (usage: TokenUsage) => void): Promise<{ contradictions: C[]; corroborations: K[] }> {
    return this.core.recordFacts(sessionId, userMessage, statedFacts, onUsage)
  }

  /** Proposes consolidation and archive changes; applies NOTHING (staged). */
  async runConsolidation(opts: { manual?: boolean; onUsage?: (usage: TokenUsage) => void } = {}): Promise<ConsolidationRunResult> { return this.core.runConsolidation(opts) }

  async getConsolidationProposals(): Promise<Prop[]> { return this.p.repo.list<Prop>(this.p.keys.proposals) }

  /** What staged forgetting has set aside. Nothing in it is deleted. */
  async getArchivedFacts(): Promise<F[]> { return this.p.repo.list<F>(this.p.keys.archive) }

  /** Drops a proposal and remembers its signature so it is not raised again. */
  async dismissProposal(index: number): Promise<Prop | undefined> { return this.core.dismissProposal(index) as Promise<Prop | undefined> }

  /** The user's explicit yes; applies one staged proposal as one audit group (undo reverts it all). */
  async acceptProposal(index: number, sessionId = 'memory'): Promise<{ ok: boolean; message: string }> { return this.core.acceptProposal(index, sessionId) }

  /** Puts an archived entry back among the live facts (audited; undoable). */
  async restoreArchivedFact(listIndex: number, sessionId = 'memory'): Promise<F | undefined> { return this.core.restoreArchivedFact(listIndex, sessionId) }

  /** Promotes the nth pending entry to durable memory; the promotion-time contradiction check is advisory only. */
  async confirmPendingFact(index: number, onUsage?: (usage: TokenUsage) => void): Promise<PendingConfirmation<F> | undefined> { return this.core.confirmPendingFact(index, onUsage) }

  /** Removes the nth pending entry and records it as rejected (`user_explicit`). */
  async rejectPendingFact(index: number): Promise<P | undefined> { return this.core.rejectPendingFact(index) as Promise<P | undefined> }

  /** Bulk-confirms every pending entry in one category (one check per fact; each moves on its own). */
  async confirmPendingCategory(category: string, onUsage?: (usage: TokenUsage) => void): Promise<PendingConfirmation<F>[]> { return this.core.confirmPendingCategory(category, onUsage) }

  /** Bulk-rejects every pending entry in one category. */
  async rejectPendingCategory(category: string): Promise<P[]> { return this.core.rejectPendingCategory(category) as Promise<P[]> }

  /** Permanently erases one archived entry, including its pre-images in the audit log. */
  async forgetArchived(index: number): Promise<F | undefined> { return this.core.forgetArchived(index) }

  /** Read-only health snapshot. Never touches usage counters or the last-injection record. */
  async getMemoryStatus(sessionId: string): Promise<FactMemoryStatus> { return this.core.status(sessionId) }

  /** `forget digest <id>` or, with no id, every digest. Returns how many were removed. */
  async forgetDigests(id?: string): Promise<number> { return this.p.digests.forget(id) }

  /** Read-only digest reader over the same store the recall tool uses. */
  get digests(): Dg { return this.p.digests.store }

  /** Token usage of the most recent digest/flush calls made by this service (cost per session edge). */
  get digestUsage(): { inputTokens: number; outputTokens: number; costUsd: number } { return this.p.digests.usage }

  /** The session-edge digest (one bounded call, fail-open). Callers gate on the digest flag; never call from inside a turn. */
  async writeSessionDigest(sessionId: string, transcript: ChatMessage[], onUsage?: (usage: TokenUsage) => void): Promise<SessionDigest | null> {
    return this.p.digests.writeSessionDigest(sessionId, transcript, onUsage)
  }

  /** Ends the conversation's digest identity so the next conversation under the same session id gets a new digest. */
  async endDigestConversation(sessionId: string): Promise<void> { return this.p.digests.endDigestConversation(sessionId) }

  /** Pre-compaction flush: candidates go to the pending queue only, never durable. Fail-open: 0 on any failure. */
  async flushBeforeCompaction(sessionId: string, older: ChatMessage[], onUsage?: (usage: TokenUsage) => void): Promise<number> { return this.p.digests.flushBeforeCompaction(sessionId, older, onUsage) }

  /** Entries a keyed update replaced, newest first, after the set-aside store's entries (`restore` and `forget` index this one list). */
  async listArchive(): Promise<F[]> {
    const key = this.p.keys.retired
    if (!key) throw new Error('fact memory has no retired key')
    const retired = await this.p.repo.list<F>(key)
    return [...(await this.getArchivedFacts()), ...[...retired].reverse()]
  }

  private get snap(): FactMemorySnapshotPorts {
    if (!this.p.snapshots) throw new Error('fact memory has no snapshot ports')
    return this.p.snapshots
  }

  /** Read-only snapshot: facts, reminders, pending guesses and the experience lists cut to the preview limit (newest first). The result type is the app's own: pass it as `T`. */
  async memorySummary<T = ReturnType<typeof summarizeMemory>>(sessionId: string): Promise<T> {
    const snap = this.snap
    const { facts } = await this.loadFacts(sessionId, { record: false })
    const reminders = await snap.reminders()
    const pending = await this.core.pendingList<P>()
    return summarizeMemory(facts, reminders, pending, this.snap.experience(), this.snap.previewLimit) as unknown as T
  }

  /** Full, unbounded snapshot for an export: everything in the summary uncut, plus digests, the archive, the audit log without forgotten pre-images and the governance state. */
  async memoryExport<T = Record<string, unknown>>(sessionId: string): Promise<T> {
    const summary = await this.memorySummary<{ facts: F[]; reminders: unknown[]; pending: P[] }>(sessionId)
    return {
      exportedAt: this.snap.clock(),
      facts: summary.facts,
      reminders: summary.reminders,
      pending: summary.pending,
      experience: this.snap.experience(),
      digests: await (this.digests as unknown as { exportAll(): Promise<unknown[]> }).exportAll(),
      retired: await this.listArchive(),
      audit: withholdForgotten<F, Op>(await this.getAuditLog(Number.MAX_SAFE_INTEGER)),
      governance: { mode: this.snap.writeMode(), off: await this.snap.isMemoryOff() },
    } as unknown as T
  }
}
