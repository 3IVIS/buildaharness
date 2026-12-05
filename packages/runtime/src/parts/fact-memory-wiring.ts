// The plumbing around a fact-memory service that every app needs and none should write twice: the transaction runner (one writer at a
// time, all writes of an operation land together, events are handed to extra sinks only after they landed and only for changes that
// were stored), the event funnel (numbered, optionally kept in a bounded stored log), the bounded audit log with its consolidation
// watermark, the readers of both logs, and the session-edge digests (one bounded fail-open call at a session end, one before a
// compaction, the cost of those calls counted, `/memory off` respected). What stays the app's: its fact type, the single durable
// commit point (a structural test pins it to one place in the app's service), the flags, and the model call that writes a digest.
// Shared part (parts.fact_memory_wiring).
import type { ChatMessage } from '../llm-client'
import type { TokenUsage } from '../llm-client'
import { appendAuditEntries as coreAppendAuditEntries, type AuditDraftOf, type AuditEntryOf } from './fact-memory-core'
import { appendToEventLog, filterEvents, stampEvents, type EventFilter, type EventSink, type MemoryEvent, type MemoryEventDraft } from './fact-memory-events'
import { FactTransaction, type FactRepository } from './fact-memory-store'
import type { SessionDigest } from './fact-memory-digest'

/** One operation's pending writes, and the events to hand to the sinks once those writes have landed. */
export class FactEventTransaction extends FactTransaction {
  readonly events: MemoryEvent[] = []
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export interface FactWiringPorts<F, Op extends string, Tx extends FactEventTransaction> {
  /** Reads outside a transaction. */
  repo: FactRepository
  /** Raw record reads (the consolidation watermark is one record, not a list). */
  raw: { get(key: string): Promise<unknown> }
  /** One writer at a time (the shared write lock). Not reentrant. */
  lock: <T>(task: () => Promise<T>) => Promise<T>
  /** The app's transaction class over the repository (a subclass of `FactEventTransaction`). */
  makeTransaction: (repo: FactRepository) => Tx
  clock(): string
  keys: { audit: string; events: string; consolidationState: string }
  /** How many audit entries rotation keeps (plus any newer than the watermark), and how many events the stored log keeps. */
  auditKeep: number
  eventsKeep: number
  /** Whether events are kept in the stored log (read at each emit). Sinks receive them either way. */
  eventsStored(): boolean
}

export class FactMemoryWiring<F, Op extends string, Tx extends FactEventTransaction = FactEventTransaction> {
  private sinks: EventSink[] = []
  private lastEventSeq = 0

  constructor(private readonly p: FactWiringPorts<F, Op, Tx>) {}

  /** Extra destinations for events (the eval collector); each receives every event, whether or not the stored log is on. */
  addEventSink(sink: EventSink): void {
    this.sinks.push(sink)
  }

  /**
   * Every change to the fact stores runs through here: one writer at a time, and all of an operation's writes land together or
   * not at all. Never call a model inside `task` (it would stall every other write), and never call a method that opens another
   * transaction (the lock is not reentrant): pass `repo` down instead. The audit log lands first (it holds the pre-images).
   */
  async transaction<T>(task: (repo: Tx) => Promise<T>): Promise<T> {
    const { result, events } = await this.p.lock(async () => {
      const repo = this.p.makeTransaction(this.p.repo)
      const result = await task(repo)
      await repo.commit([this.p.keys.audit])
      return { result, events: repo.events }
    })
    // Outside the lock, and only for changes that were actually stored.
    if (events.length > 0) {
      for (const sink of this.sinks) {
        try { await sink.emit(events) } catch { /* observability must not break a memory write */ }
      }
    }
    return result
  }

  /** Stamps seq/at and adds the events to the stored log (when it is on); `transaction()` hands them to the sinks once the commit has landed. */
  async emitEvents(drafts: MemoryEventDraft[], repo: Tx): Promise<void> {
    const stored = this.p.eventsStored()
    if (drafts.length === 0 || (!stored && this.sinks.length === 0)) return
    const log = stored ? await repo.list<MemoryEvent>(this.p.keys.events) : []
    const { events, lastSeq } = stampEvents(drafts, log, this.lastEventSeq, this.p.clock())
    this.lastEventSeq = lastSeq
    if (stored) repo.put(this.p.keys.events, appendToEventLog(log, events, this.p.eventsKeep))
    repo.events.push(...events)
  }

  /** Adds drafts to the stored audit log, rotated; the watermark is only read when the log is long enough to rotate. */
  async appendAuditEntries(drafts: AuditDraftOf<F, Op>[], repo: Tx): Promise<void> {
    const log = await repo.list<AuditEntryOf<F, Op>>(this.p.keys.audit)
    const rotates = log.length + drafts.length > this.p.auditKeep
    const watermark = rotates ? (((await this.p.raw.get(this.p.keys.consolidationState)) as { lastSeq?: number } | undefined)?.lastSeq ?? 0) : 0
    repo.put(this.p.keys.audit, coreAppendAuditEntries<F, Op>(log, drafts, { at: this.p.clock(), keep: this.p.auditKeep, watermark }))
  }

  /** The newest transition events, optionally for one fact id or attribute key. */
  async getEvents<E extends MemoryEvent = MemoryEvent>(limit = 50, filter: EventFilter = {}): Promise<E[]> {
    const log = await this.p.repo.list<MemoryEvent>(this.p.keys.events)
    return filterEvents(log, filter).slice(-limit) as E[]
  }

  /** The audit log, newest last; the last `limit` entries. */
  async getAuditLog(limit = 20): Promise<AuditEntryOf<F, Op>[]> {
    const log = await this.p.repo.list<AuditEntryOf<F, Op>>(this.p.keys.audit)
    return log.slice(-limit)
  }
}

// ---- session-edge digests ----

export interface DigestWritingResult<Fact> {
  digest: SessionDigest
  facts: Fact[]
}

export interface SessionDigestPorts<Fact, Store> {
  /** `/memory off`: no model spend, no write. */
  isMemoryOff(): Promise<boolean>
  /** The store of digests, made once on first use. */
  makeStore(): Store
  /** One bounded call that writes or refreshes the conversation's digest, bound to the app's client and model. Null: nothing written. */
  write(args: { sessionId: string; messages: ChatMessage[]; extractFacts: boolean }, onUsage: (usage: TokenUsage) => void): Promise<DigestWritingResult<Fact> | null>
  /** Ends the conversation's digest identity so the next conversation under the same session id gets a new digest. */
  end(sessionId: string): Promise<void>
  /** Judges the flush candidates and queues the survivors through the one cross-turn entry point; returns how many were queued. */
  queueCandidates(sessionId: string, candidates: Fact[]): Promise<number>
  /** A compaction's own summary message starts with this and was flushed when it was made, so it is not read again. */
  summaryHeader: string
}

export interface DigestUsage { inputTokens: number; outputTokens: number; costUsd: number }

export class FactSessionDigests<Fact, Store extends { forget(id?: string): Promise<number> }> {
  private storeInstance?: Store
  /** Token usage of the digest and flush calls this service has made (the cost of a session edge). */
  usage: DigestUsage = { inputTokens: 0, outputTokens: 0, costUsd: 0 }

  constructor(private readonly p: SessionDigestPorts<Fact, Store>) {}

  /** The read-only digest reader, over the same store the recall tool uses. */
  get store(): Store {
    return (this.storeInstance ??= this.p.makeStore())
  }

  private readonly track = (onUsage?: (usage: TokenUsage) => void) => (usage: TokenUsage): void => {
    this.usage = {
      inputTokens: this.usage.inputTokens + usage.inputTokens,
      outputTokens: this.usage.outputTokens + usage.outputTokens,
      costUsd: this.usage.costUsd + (usage.costUsd ?? 0),
    }
    onUsage?.(usage)
  }

  /** The session-edge digest (`/new`, exit). Fail-open: any failure leaves the previous digest untouched. Skipped without a user message. Never call from inside a turn. */
  async writeSessionDigest(sessionId: string, transcript: ChatMessage[], onUsage?: (usage: TokenUsage) => void): Promise<SessionDigest | null> {
    if (!transcript.some((m) => m.role === 'user')) return null
    if (await this.p.isMemoryOff()) return null
    try {
      const result = await this.p.write({ sessionId, messages: transcript, extractFacts: false }, this.track(onUsage))
      return result?.digest ?? null
    } catch {
      return null
    }
  }

  async endDigestConversation(sessionId: string): Promise<void> {
    await this.p.end(sessionId)
  }

  /** The pre-compaction flush, given exactly the messages compaction is about to drop. Candidates go to the pending queue only. Fail-open: 0 on any failure. */
  async flushBeforeCompaction(sessionId: string, older: ChatMessage[], onUsage?: (usage: TokenUsage) => void): Promise<number> {
    const messages = older.filter((m) => !m.content.startsWith(this.p.summaryHeader))
    if (!messages.some((m) => m.role === 'user')) return 0
    if (await this.p.isMemoryOff()) return 0
    try {
      const result = await this.p.write({ sessionId, messages, extractFacts: true }, this.track(onUsage))
      if (!result) return 0
      return await this.p.queueCandidates(sessionId, result.facts)
    } catch {
      return 0
    }
  }

  /** Removes one digest by id, or every digest; returns how many. */
  forget(id?: string): Promise<number> {
    return this.store.forget(id)
  }
}

