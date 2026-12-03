import type { ExperienceStore, StrategyWeightKey, DecompositionEntry, RecoverySequenceEntry, ExperienceStoreData, ExternalContradictionInput } from '@buildaharness/harness'
import {
  admitCandidate as coreAdmitCandidate, excludeInjectedBlock as coreExcludeInjectedBlock, renderFactsBlock as coreRenderFactsBlock, factLine, mergeTurnFacts,
  appendAuditEntries as coreAppendAuditEntries, withholdForgotten as coreWithholdForgotten,
  knownFactKeys, candidateFromStatedFact, stampEvents, appendToEventLog,
  FactMemoryService,
  type AdmitDecision as CoreAdmitDecision, type RenderedFacts as CoreRenderedFacts,
} from '@buildaharness/runtime'
import type { MemoryAdapter, ReminderStore, ReminderRecord, ILLMClient, TokenUsage, ChatMessage } from '@buildaharness/runtime'
import { explicitEnvOverride } from './layer-policy-wiring.js'
import { extractFactsFromTurn, migrateFact, tierForFact, isKnowledgeTier, type UserFact } from './fact-extraction.js'
import { checkForContradictions, semanticContradictionEnabled, type Corroboration } from './contradiction-checker.js'
import { DigestStore, writeDigest, endConversation, type SessionDigest } from './episodic-digest.js'
import { SUMMARY_HEADER } from './transcript-compaction.js'
import type { StatedFact, FactCategory, } from './turn-intent-classifier.js'
import { eventFromAudit, filterEvents, MEMORY_EVENTS_KEY, MEMORY_EVENTS_KEEP, type EventSink, type EventFilter, type MemoryEvent, type MemoryEventDraft } from './memory-events.js'
import { KeyValueFactRepository, FactTransaction, type FactRepository } from './fact-repository.js'
import { withMemoryWriteLock } from './memory-write-lock.js'
import { DEFAULT_MEMORY_WRITE_MODE, type MemoryWriteMode, type CrossTurnWriter } from './memory-governance.js'
import {
  memoryConsolidationEnabled, memoryRetentionDays, proposeConsolidationOps, findArchiveCandidates,
  type ConsolidationProposal,
} from './memory-consolidation.js'
import type { VerifiedReviewOp } from './memory-reviewer.js'
import {
  DEFAULT_MEMORY_BUDGET_CHARS as CONTRACT_BUDGET_CHARS, AUDIT_LOG_KEEP as CONTRACT_AUDIT_LOG_KEEP, STORE_KEYS,
  TIER_PRIORITY as CONTRACT_TIER_PRIORITY,
} from './_memory-core-generated.js'

// Most-recent facts (and, separately, active reminders) injected into the system prompt each
// turn — a hard cap, not a summary, so this stays cheap even as the fact/reminder store grows.
export const FACT_CAP = 20

/** Default character budget for the rendered facts block under `AUDIT_MEMORY_BUDGETED_RENDER` (M0 measured ~195 tokens ≈ 800 chars for 20 facts; this leaves room for roughly 5x that). */
export const DEFAULT_MEMORY_BUDGET_CHARS: number = CONTRACT_BUDGET_CHARS

/** Append-only store of entries a keyed fact replaced (M1); the M2 audit log will subsume it. */
export const RETIRED_FACTS_KEY: string = STORE_KEYS.retired

/** M2: append-only change log with pre-images. Global, never cleared by `/new` (same convention as DURABLE_FACTS_KEY). */
export const AUDIT_LOG_KEY: string = STORE_KEYS.audit
/** M2/M5: highest audit `seq` already consolidated; the audit log never rotates away an entry newer than this. Absent until M5 writes it. */
export const CONSOLIDATION_STATE_KEY: string = STORE_KEYS.consolidationState
/** M2: how many audit entries rotation keeps (plus any newer than the consolidation watermark). */
export const AUDIT_LOG_KEEP: number = CONTRACT_AUDIT_LOG_KEEP
/**
 * M6: `/memory off` — when `{ off: true }`, nothing writes memory for this install (facts, pending
 * queue, and every later writer: M3 digests, M4 reviewer, M5 consolidation must check
 * `MemoryService.isMemoryOff()` first). Reads, forget, reject and undo still work: switching writes
 * off never traps the user's existing data. Global, never cleared by `/new`.
 */
export const MEMORY_OFF_KEY: string = STORE_KEYS.off

/** M5: staged proposals awaiting the user (`/memory consolidate`). Global, never cleared by `/new`. */
export const CONSOLIDATION_PROPOSALS_KEY: string = STORE_KEYS.proposals
/** M5: entries the user accepted an archive proposal for. Recoverable (`/memory archive restore`), never deleted by this phase. */
export const ARCHIVED_FACTS_KEY: string = STORE_KEYS.archive

export type AuditOp = 'add' | 'replace' | 'retire' | 'remove' | 'confirm' | 'reject' | 'undo' | 'archive' | 'restore'

const withholdForgotten = (log: AuditEntry[]): AuditEntry[] => coreWithholdForgotten<UserFact, AuditOp>(log)

export interface AuditEntry {
  seq: number
  at: string
  op: AuditOp
  /** `text|extractedAt` of the fact the entry concerns (M1's id convention). */
  factId: string
  /** Pre-image (redacted text only — the gate redacts before anything reaches the log). */
  before?: UserFact
  after?: UserFact
  /** Which store the change was made to. */
  store: 'durable' | 'pending' | 'rejected'
  writer: string
  turn: string
  /** Set on an `undo` entry: the seq it reverted. */
  undoes?: number
  /** M6: the user erased this fact from history (`/memory archive forget`); before/after were removed and the entry can no longer be undone. */
  erased?: boolean
  /** Export only: the images of a forgotten fact are left out of `/memory export`; the stored log still has them so `/memory undo` works. */
  withheld?: boolean
  /** M5: entries applied together (one consolidation proposal) share a group; undoing one undoes the group. */
  group?: string
  /** M5: position the pre-image held in the durable list, so undo restores order exactly. */
  index?: number
}

type AuditDraft = Omit<AuditEntry, 'seq' | 'at'>

// Deliberately NOT suffixed with a sessionId — clearSession() only deletes `facts:${sessionId}`,
// so a fact stored here (see recordFacts()) survives /new the same way reminderStore/
// experienceStore already do (see AssistantSession.clearSession's doc comment on why those stay
// untouched). This personal-assistant is single-user/single-install, so one global durable-fact
// list (not per-session) is the right shape — matching reminderStore/experienceStore's own
// precedent.
export const DURABLE_FACTS_KEY: string = STORE_KEYS.durable

/**
 * Global, never cleared by `/new` — same retention shape as DURABLE_FACTS_KEY (a pending fact
 * shouldn't vanish just because the session changed). Phase 3 of
 * the internal plan: a `model_inferred` fact
 * that reached `durable: true, confidence: 'medium'` lands here instead of being silently
 * promoted or silently dropped — see `recordFacts()`'s promotion policy and
 * `confirmPendingFact()`/`rejectPendingFact()` below.
 */
export const PENDING_CONFIRMATION_KEY: string = STORE_KEYS.pending

/**
 * Global, never cleared by `/new`. Holds facts removed from `facts:${sessionId}`/
 * PENDING_CONFIRMATION_KEY either by an entry-time retraction (a later statement contradicts an
 * unconfirmed guess — see `recordFacts()`) or by an explicit `/memory reject`. Rejected facts are
 * remembered, not blacklisted: the entry-time check compares new statements against this pool
 * too, so a matching restatement can re-enter PENDING_CONFIRMATION_KEY tagged
 * `previouslyRejected` instead of being silently re-asked forever or silently refused forever.
 */
export const REJECTED_FACTS_KEY: string = STORE_KEYS.rejected

/** Bound on how many learned decompositions/recovery sequences `getMemorySummary()` includes — see MemorySummary's doc comment. */
export const MEMORY_SUMMARY_PREVIEW_LIMIT = 20

/** A `model_inferred` fact sitting in PENDING_CONFIRMATION_KEY, awaiting `/memory confirm`/`/memory reject`. */
export interface PendingFact extends UserFact {
  category: FactCategory
  /** True when this exact fact previously lived in REJECTED_FACTS_KEY and was corroborated back in by a later, differently-phrased restatement — see `recordFacts()`'s corroboration handling. `/memory` surfaces this so the user sees the prior rejection instead of the fact looking brand new. */
  previouslyRejected?: boolean
  /** M4: `retire` marks a reviewer proposal to retire an existing durable fact (`retireTargetId` = its `text|extractedAt`) rather than add one; confirming it retires, never adds. */
  proposedOp?: 'retire'
  retireTargetId?: string
  /** M4: who staged this entry and what the semantic verifier said, shown in `/memory`. */
  stagedBy?: 'reviewer'
  verification?: 'supported' | 'unsupported' | 'not_checked'
}

/** What `stageReviewerOps()` did with a batch, for tests and `/memory` diagnostics. */
export interface StageReviewerResult {
  staged: number
  /** Unsupported by the verifier, kept session-scoped only. */
  sessionScoped: number
  /** Refused by a plain-code gate (retire of a user_asserted fact, unknown target) or dropped by the write gate. */
  refused: number
  /** The signal fired before the write: nothing was written. */
  aborted: boolean
}

/** An entry in REJECTED_FACTS_KEY — see that constant's doc comment. */
export interface RejectedFact {
  text: string
  rejectedAt: string
  rejectionSource: 'auto_retracted' | 'user_explicit'
}

/**
 * Read-only snapshot returned by `getMemorySummary()` — see that method's doc comment.
 * `decompositions`/`recoverySequences` are capped at the 20 most recently learned entries
 * (newest first) so `/memory` stays scannable after months of accumulated learning; `/memory
 * export` (see `exportMemory()`) returns every category unbounded, since a file on disk doesn't
 * have the same terminal-scrollback concern a REPL print does. `pending`/`rejected` are their
 * stores' full, unbounded contents — neither is expected to grow anywhere near
 * MEMORY_SUMMARY_PREVIEW_LIMIT in practice, unlike decompositions/recoverySequences.
 */
export interface MemorySummary {
  facts: UserFact[]
  reminders: ReminderRecord[]
  pending: PendingFact[]
  experience: {
    strategyWeights: Record<StrategyWeightKey, number>
    decompositions: DecompositionEntry[]
    recoverySequences: RecoverySequenceEntry[]
  }
}

/** Full, unbounded snapshot written by `/memory export` — every ExperienceStore category plus facts/reminders/pending-confirmation, as plain JSON. */
export interface MemoryExport {
  exportedAt: string
  facts: UserFact[]
  reminders: ReminderRecord[]
  pending: PendingFact[]
  experience: ExperienceStoreData
  /** M3: every stored episodic digest, unbounded and regardless of retention. */
  digests?: SessionDigest[]
  /** M6: facts a keyed update replaced (and, after M5, archived) — covered by export so nothing the assistant holds about the user is missing from it. */
  retired?: UserFact[]
  /** M6: the audit log (redacted text only, by the M2 gate). Empty when the audit-log flag is off. */
  audit?: AuditEntry[]
  /** M6: governance state at export time. */
  governance?: { mode: MemoryWriteMode; off: boolean }
}

/** M6: what the facts block of the most recent turn actually contained ("Why?" panel, `/why`). */
export interface MemoryInjection {
  /** Facts placed in the prompt, in render order. */
  facts: { text: string; unconfirmed: boolean }[]
  /** In-scope live facts that did NOT make it into the prompt (budget or the legacy 20-fact cap). */
  notShown: number
}

/** M6: store-health snapshot for `/doctor` and the memory panel. Read-only; never touches usage counters. */
export interface MemoryStatus {
  mode: MemoryWriteMode
  off: boolean
  budgetedRender: boolean
  budgetChars: number
  /** Characters the in-scope live facts would need if all were rendered. */
  storeChars: number
  liveFacts: number
  pending: number
  flaggedPending: number
  retired: number
  auditEnabled: boolean
  auditEntries: number
  /** Highest audit seq already consolidated (M5 writes `memory:consolidation-state`); undefined until then. */
  lastConsolidatedSeq?: number
  lastConsolidationAt?: string
  lastInjection?: MemoryInjection
}

/** M6 extension point for M5: what a consolidation run reports back to `/memory consolidate`. */
export type ConsolidationOutcome = { status: 'done'; message: string } | { status: 'nothing_to_do'; message: string }
/** M5 registers one of these via `MemoryService.registerConsolidator()`; it proposes through `submit` so governance, the gate and the audit log apply. */
export type MemoryConsolidator = (ctx: { submit: MemoryService['submitCandidate']; sessionId: string }) => Promise<ConsolidationOutcome>

/** Result of a single fact's promotion-time (`/memory confirm`) or corroboration-driven (medium→high) admission into DURABLE_FACTS_KEY — see `confirmPendingFact()`. */
export interface PendingConfirmationOutcome {
  fact: UserFact
  /** Set when the promotion-time check (checkForContradictions against current Knowledge) found a conflict — advisory only, matching every other contradiction check in this codebase: the promotion still succeeds regardless. */
  conflictNotice?: string
}

/** `recordFacts()`'s return — see its doc comment's "Ordering constraint" note on why callers must read this before building any contradiction notice for the turn. */
export interface RecordFactsResult {
  contradictions: ExternalContradictionInput[]
  corroborations: Corroboration[]
}

/** Live keyed durable facts as `{key, text}`, newest first, one per key, capped; empty when keyed supersession is off. */
function knownKeysOf(durable: UserFact[], limit = 30): { key: string; text: string }[] {
  return memoryBudgetedRenderEnabled() ? knownFactKeys(durable, limit) : []
}

/**
 * `AUDIT_MEMORY_BUDGETED_RENDER` gate (M1 of the agent memory framework plan). Gates budgeted/
 * priority rendering, keyed supersession and usage fields. `=0`/`off` restores `slice(-FACT_CAP)`
 * and append-only writes. Default **ON** (M7 corrections scenario, 2 of 2 seeds: lexicalOff FAIL, memoryM12On PASS);
 * `0`/`false`/`off`/`no`/`disabled` restores the legacy path. Read fresh each call; this is the one read point.
 */
export function memoryBudgetedRenderEnabled(env?: Record<string, string | undefined>): boolean {
  const source = env ?? (typeof process !== 'undefined' ? process.env : {})
  const raw = String(source.AUDIT_MEMORY_BUDGETED_RENDER ?? '').trim().toLowerCase()
  return !['0', 'false', 'off', 'no', 'disabled'].includes(raw)
}

/** `AUDIT_MEMORY_WRITE_GATE`: semantic secret redaction + injection judgement before promotion, failing closed. Default OFF until the real-model pilot (plan defaults rule); `1/true/on/yes/enabled` enables. */
export function memoryWriteGateEnabled(env?: Record<string, string | undefined>): boolean {
  const source = env ?? (typeof process !== 'undefined' ? process.env : {})
  return ['1', 'true', 'on', 'yes', 'enabled'].includes(String(source.AUDIT_MEMORY_WRITE_GATE ?? '').trim().toLowerCase())
}

/** `AUDIT_MEMORY_AUDIT_LOG`: append-only `memory:audit`. Default OFF until the pilot; `=0` restores the unlogged path. */
export function memoryAuditLogEnabled(env?: Record<string, string | undefined>): boolean {
  const source = env ?? (typeof process !== 'undefined' ? process.env : {})
  return ['1', 'true', 'on', 'yes', 'enabled'].includes(String(source.AUDIT_MEMORY_AUDIT_LOG ?? '').trim().toLowerCase())
}

/** `AUDIT_MEMORY_EVENTS`: metadata-only transition events (kind, reason code, source refs, ids; no fact text unless the audit log is on). Default ON; `=0`/`off` restores no events. */
export function memoryEventsEnabled(env?: Record<string, string | undefined>): boolean {
  const source = env ?? (typeof process !== 'undefined' ? process.env : {})
  return !['0', 'false', 'off', 'no', 'disabled'].includes(String(source.AUDIT_MEMORY_EVENTS ?? '').trim().toLowerCase())
}

/** Outcome of `admitCandidate()` for one candidate. `session` = kept session-scoped only, never durable or pending. */
export type AdmitDecision = CoreAdmitDecision<UserFact>

/**
 * The single judgement step every writer's candidate passes through before it can be promoted (M2). The rule lives in
 * the shared part (`admitCandidate` in `@buildaharness/runtime`); this keeps the app's name and `UserFact` type.
 */
export function admitCandidate(candidate: UserFact, gateOn: boolean): AdmitDecision {
  return coreAdmitCandidate(candidate, gateOn)
}

export const excludeInjectedBlock: (text: string, injectedBlock: string) => string = coreExcludeInjectedBlock

const TIER_PRIORITY: Record<string, number> = CONTRACT_TIER_PRIORITY

export type RenderedFacts = CoreRenderedFacts<UserFact>

/**
 * Renders facts by priority and character budget, not by position (the rule is the shared part's `renderFactsBlock`;
 * the app supplies its tier of a fact and the tier priorities). Pure.
 */
export function renderFactsBlock(inScope: UserFact[], budgetChars: number): RenderedFacts {
  return coreRenderFactsBlock(inScope, budgetChars, { tierOf: tierForFact, tierPriority: TIER_PRIORITY })
}

/**
 * `AUDIT_MODEL_INFERRED_FACTS` gate — feature-value audit (Phase C3 of the internal plan).
 * Default **ON**: `classifyTurnIntent`'s `statesDurableFacts` (source `model_inferred`) reach
 * memory today, so an unset / empty / truthy value keeps that behaviour. Set to a falsy value
 * (`0` / `false` / `off` / `no` / `disabled`) to drop them, leaving only the lexical
 * `user_asserted` pass. Gates the *consumption* of the classifier's facts, not the classifier call
 * (which also produces the intent/risk fields every arm needs). Read at exactly one call site —
 * `buildTurnFacts()` below. Same shape as `semanticContradictionEnabled()` (contradiction-checker.ts).
 */
export function modelInferredFactsEnabled(env?: Record<string, string | undefined>): boolean {
  const source = env ?? (typeof process !== 'undefined' ? process.env : {})
  const raw = String(source.AUDIT_MODEL_INFERRED_FACTS ?? '').trim().toLowerCase()
  if (raw === '') return true
  return !['0', 'false', 'off', 'no', 'disabled'].includes(raw)
}

/**
 * The exact lexical+LLM merge `recordFacts()` uses to decide what to write to the fact stores,
 * exposed (Phase 4 of the internal plan) so a
 * caller can seed `HarnessRunParams.currentTurnFacts` (harness-bridge.ts's `factExtractor`) with
 * the identical merged, deduplicated list — instead of harness-bridge.ts recomputing only the free
 * lexical half and never seeing an LLM-caught fact at all, which left a same-turn LLM-caught fact
 * invisible to contradiction detection. Two independent calls with the same arguments (one here to
 * build a harness run's currentTurnFacts before the run, one inside `recordFacts()` itself after
 * it) each stamp their own `extractedAt` — harmless, since neither call's result is compared
 * against the other's by identity.
 */
export function buildTurnFacts(sessionId: string, userMessage: string, statedFacts: StatedFact[], policyEnabled: boolean = true, now: () => string = () => new Date().toISOString()): UserFact[] {
  const lexicalFacts = extractFactsFromTurn(userMessage, `turn:${sessionId}`)
  // The single AUDIT_MODEL_INFERRED_FACTS read: every path a `model_inferred` fact takes into the
  // session store, durable store, pending-confirmation queue, prompt or the harness's
  // currentTurnFacts goes through this function, so dropping them here (and only here) leaves the
  // classifier call itself and the lexical `user_asserted` pass untouched.
  // AL8a: `policyEnabled` is the layer policy's verdict for model_inferred_facts (default true =
  // today's behaviour); an explicit AUDIT_MODEL_INFERRED_FACTS value still wins over it.
  const llmFacts: UserFact[] = (explicitEnvOverride('AUDIT_MODEL_INFERRED_FACTS') ?? policyEnabled) && modelInferredFactsEnabled()
    ? statedFacts.map((fact) => candidateFromStatedFact(fact, now(), `turn:${sessionId}`))
    : []
  return mergeTurnFacts(lexicalFacts, llmFacts)
}

/** One memory operation: its pending writes, and the events to hand to the sinks once those writes have landed. */
class MemoryTransaction extends FactTransaction {
  readonly events: MemoryEvent[] = []
}

/**
 * Owns fact/reminder/experience reads that feed each turn's system prompt, fact capture, and the
 * `/memory`/`/memory export` read-only snapshots — the "what has this assistant learned" surface
 * of PersonalAssistant, split out in Phase 4d of the architecture remediation plan. `llmClient`/
 * `model` were added in Phase 3 of the fact-extraction-confidence plan — `recordFacts()`'s
 * entry-time consistency check and the promotion-time check in `confirmPendingFact()` both run
 * the same `checkForContradictions` the harness's own per-turn contradiction hook already uses,
 * rather than building a second mechanism.
 */
export class MemoryService {
  /** Every fact list goes through this seam (see fact-repository.ts); the key-value implementation keeps today's keys. */
  private readonly repo: FactRepository

  constructor(
    private readonly memory: MemoryAdapter,
    private readonly reminderStore: ReminderStore,
    private readonly experienceStore: ExperienceStore,
    private readonly llmClient: ILLMClient,
    private readonly model: () => string | undefined,
    /** Resolves to `config.activeProject` if the user set one via `/project <name>`, else the workspace root — read through a getter (same convention as `model` above) so a mid-session `/project`/`/config set activeProject` change takes effect on the very next turn. See UserFact.project's doc comment for how this is used. */
    private readonly currentProject: () => string = () => '',
    /** M1: character budget for the facts block under `AUDIT_MEMORY_BUDGETED_RENDER` (config `memoryBudgetChars`). */
    private readonly memoryBudgetChars: () => number = () => DEFAULT_MEMORY_BUDGET_CHARS,
    /** M6: governance mode (config `memoryWriteMode`), read through a getter like the others so a live change applies on the next write. Resolved here and nowhere else. */
    private readonly writeMode: () => MemoryWriteMode = () => DEFAULT_MEMORY_WRITE_MODE,
    /** Time source for every timestamp this service writes (extractedAt of stated facts, audit `at`, retiredAt, usage flush). Injectable so the cross-runtime conformance fixtures are byte-reproducible; default is wall-clock, i.e. no behaviour change. */
    private readonly clock: () => string = () => new Date().toISOString(),
  ) {
    this.repo = new KeyValueFactRepository(memory)
    this.core = this.makeCore()
  }

  /** The orchestration (record, stage, consolidate, confirm, undo, forget, load, usage) is the shared part; this class keeps the app's own types, stores, flags and the single durable commit point. */
  private readonly core: FactMemoryService<UserFact, StatedFact, ExternalContradictionInput, Corroboration, MemoryTransaction>

  private makeCore(): FactMemoryService<UserFact, StatedFact, ExternalContradictionInput, Corroboration, MemoryTransaction> {
    return new FactMemoryService<UserFact, StatedFact, ExternalContradictionInput, Corroboration, MemoryTransaction>({
      repo: this.repo,
      raw: this.memory,
      keys: { durable: DURABLE_FACTS_KEY, pending: PENDING_CONFIRMATION_KEY, rejected: REJECTED_FACTS_KEY, retired: RETIRED_FACTS_KEY, archive: ARCHIVED_FACTS_KEY, audit: AUDIT_LOG_KEY, proposals: CONSOLIDATION_PROPOSALS_KEY, consolidationState: CONSOLIDATION_STATE_KEY },
      sessionKey: (sessionId) => `facts:${sessionId}`,
      clock: () => this.clock(),
      currentProject: () => this.currentProject(),
      writeMode: () => this.writeMode(),
      budgetChars: () => this.memoryBudgetChars(),
      factCap: FACT_CAP,
      flags: {
        budgetedRender: () => memoryBudgetedRenderEnabled(),
        writeGate: () => memoryWriteGateEnabled(),
        auditLog: () => memoryAuditLogEnabled(),
        consolidation: () => memoryConsolidationEnabled(),
        semanticContradiction: () => semanticContradictionEnabled(),
      },
      isMemoryOff: () => this.isMemoryOff(),
      transaction: (task) => this.transaction(task),
      commitDurable: (repo, next, drafts) => this.commitDurable(repo, next, drafts as AuditDraft[] | undefined),
      appendAudit: (drafts, repo) => this.appendAudit(drafts as AuditDraft[], repo),
      emitEvents: (drafts, repo) => this.emitEvents(drafts, repo),
      migrate: migrateFact,
      inKnowledge: (f) => isKnowledgeTier(tierForFact(f)),
      render: { tierOf: tierForFact, tierPriority: TIER_PRIORITY },
      buildTurnFacts: (sessionId, userMessage, stated) => buildTurnFacts(sessionId, userMessage, stated, true, this.clock),
      checkContradictions: (fresh, existing, onUsage, uncertain, rejected) => checkForContradictions(fresh, existing, this.llmClient, this.model(), onUsage, uncertain, rejected),
      proposeConsolidation: (input, onUsage) => proposeConsolidationOps(input, this.llmClient, this.model(), onUsage),
      retentionDays: () => memoryRetentionDays(),
      archiveCandidates: (durable, nowMs, days) => findArchiveCandidates(durable, nowMs, days),
    })
  }

  private consolidator?: MemoryConsolidator

  /** `/memory off` state — M3/M4/M5 writers must call this before any write or LLM spend. */
  async isMemoryOff(): Promise<boolean> {
    return ((await this.memory.get(MEMORY_OFF_KEY)) as { off?: boolean } | undefined)?.off === true
  }

  async setMemoryOff(off: boolean): Promise<void> {
    // Waits for a write already in progress, so nothing lands after this returns.
    await withMemoryWriteLock(async () => this.memory.set(MEMORY_OFF_KEY, { off, at: this.clock() }))
  }

  /**
   * Every change to the fact stores runs through here: one writer at a time, and all of an operation's writes land
   * together or not at all (see `FactTransaction`). `repo` is that transaction. Never call a model inside `task` (it
   * would stall every other memory write), and never call a method that opens another transaction (the lock is not
   * reentrant): pass `repo` down instead.
   */
  private async transaction<T>(task: (repo: MemoryTransaction) => Promise<T>): Promise<T> {
    const { result, events } = await withMemoryWriteLock(async () => {
      const repo = new MemoryTransaction(this.repo)
      const result = await task(repo)
      await repo.commit([AUDIT_LOG_KEY])
      return { result, events: repo.events }
    })
    // Outside the lock, and only for changes that were actually stored.
    if (events.length > 0) {
      for (const sink of this.eventSinks) {
        try { await sink.emit(events) } catch { /* observability must not break a memory write */ }
      }
    }
    return result
  }

  /** M5 extension point (not built here): until a consolidator is registered `/memory consolidate` says so instead of pretending. */
  registerConsolidator(fn: MemoryConsolidator | undefined): void {
    this.consolidator = fn
  }

  async consolidate(sessionId: string): Promise<ConsolidationOutcome | { status: 'unavailable' | 'blocked'; message: string }> {
    if (await this.isMemoryOff()) return { status: 'blocked', message: 'Memory writes are off (/memory on to resume).' }
    if (!this.consolidator) return { status: 'unavailable', message: 'Consolidation is not available in this build.' }
    return this.consolidator({ submit: (w, f, s) => this.submitCandidate(w, f, s), sessionId })
  }

  /** The ONE way a cross-turn candidate enters memory (the rule is the shared part's): `/memory off`, the gate, then the governance route; add-only. */
  async submitCandidate(writer: CrossTurnWriter, candidate: UserFact, sessionId: string, opts: { pendingExtras?: Partial<PendingFact>; forceGate?: boolean } = {}): Promise<{ route: 'durable' | 'pending' | 'session' | 'dropped' | 'blocked'; fact?: UserFact }> {
    return this.core.submitCandidate(writer, candidate, sessionId, opts)
  }

  /** Number of in-scope facts the last budgeted render could not show — `/memory` says "N facts not shown this turn". */
  get lastDroppedCount(): number { return this.core.lastDroppedCount }
  set lastDroppedCount(n: number) { this.core.lastDroppedCount = n }
  private digestStoreInstance?: DigestStore
  /** Incremented whenever recordFacts() or stageReviewerOps() changes any memory store; the M4 trigger compares it before and after a turn. */
  get writeCount(): number { return this.core.writeCount }
  set writeCount(n: number) { this.core.writeCount = n }
  private get lastInjection(): MemoryInjection | undefined { return this.core.lastInjection }

  /** The facts block most recently injected into a prompt (what the M4 reviewer must strip from its input). */
  getInjectedBlock(): string { return this.core.lastInjectedBlock }

  /**
   * Keys of the live durable facts, with their text, for the classifier prompt (M1 key stability:
   * the model reuses a stored key for a new value of the same attribute instead of inventing a
   * variant that would miss supersession). Newest first, capped so the prompt stays small. Empty
   * when keyed supersession is off.
   */
  async getKnownFactKeys(limit = 30): Promise<{ key: string; text: string }[]> {
    return knownKeysOf(await this.getDurableFacts(), limit)
  }

  /** Durable facts in stored order — the list a reviewer `retire` op's `targetId` indexes into. */
  async getDurableFacts(): Promise<UserFact[]> {
    return (await this.repo.list<UserFact>(DURABLE_FACTS_KEY)).map(migrateFact)
  }


  /** Stages the post-turn reviewer's operations (the rules are the shared part's): nothing reaches durable memory except through the governance route. */
  async stageReviewerOps(sessionId: string, ops: readonly VerifiedReviewOp[], durableSnapshot: readonly UserFact[], signal?: AbortSignal): Promise<StageReviewerResult> {
    return this.core.stageReviewerOps(sessionId, ops, durableSnapshot, signal)
  }


  /**
   * M2: the ONLY place `DURABLE_FACTS_KEY` is written. Every add, replace, retire, remove, confirm
   * and usage-flush goes through here, so a new writer cannot skip the audit log. A structural test
   * (memory-write-gate.test.ts) asserts this is the only call in the file that writes the durable key.
   */
  private async commitDurable(repo: MemoryTransaction, next: UserFact[], drafts: AuditDraft[] = []): Promise<void> {
    repo.put(DURABLE_FACTS_KEY, next)
    await this.appendAudit(drafts, repo)
  }

  /** `repo` joins the caller's transaction; without it the append is a transaction of its own. */
  private async appendAudit(drafts: AuditDraft[], repo?: MemoryTransaction): Promise<void> {
    if (drafts.length === 0) return
    if (!repo) return this.transaction((own) => this.appendAudit(drafts, own))
    // Every writer reaches here (commitDurable included), so every change to memory also emits its event.
    await this.emitEvents(drafts.map((d) => eventFromAudit(d, memoryAuditLogEnabled())), repo)
    if (!memoryAuditLogEnabled()) return
    await this.appendAuditEntries(drafts, repo)
  }

  /** Extra destinations for events (the eval collector); each receives every event, whether or not the stored log is on. */
  private eventSinks: EventSink[] = []
  private eventSeqLocal = 0
  addEventSink(sink: EventSink): void {
    this.eventSinks.push(sink)
  }

  /** Stamps seq/at and adds the events to the stored log (when `AUDIT_MEMORY_EVENTS` is on); `transaction()` hands them to the extra sinks once the commit has landed. */
  private async emitEvents(drafts: MemoryEventDraft[], repo: MemoryTransaction): Promise<void> {
    const stored = memoryEventsEnabled()
    if (drafts.length === 0 || (!stored && this.eventSinks.length === 0)) return
    const log = stored ? (await repo.list<MemoryEvent>(MEMORY_EVENTS_KEY)) : []
    const { events, lastSeq } = stampEvents(drafts, log, this.eventSeqLocal, this.clock())
    this.eventSeqLocal = lastSeq
    if (stored) repo.put(MEMORY_EVENTS_KEY, appendToEventLog(log, events, MEMORY_EVENTS_KEEP))
    repo.events.push(...events)
  }

  /** `/memory history events [fact]`: the newest transition events, optionally for one fact id or attribute key. */
  async getEvents(limit = 50, filter: EventFilter = {}): Promise<MemoryEvent[]> {
    const log = (await this.repo.list<MemoryEvent>(MEMORY_EVENTS_KEY))
    return filterEvents(log, filter).slice(-limit)
  }


  private async appendAuditEntries(drafts: AuditDraft[], repo: MemoryTransaction): Promise<void> {
    const log = (await repo.list<AuditEntry>(AUDIT_LOG_KEY))
    // The watermark is only read when the log is long enough to rotate (as before).
    const rotates = log.length + drafts.length > AUDIT_LOG_KEEP
    const watermark = rotates ? (((await this.memory.get(CONSOLIDATION_STATE_KEY)) as { lastSeq?: number } | undefined)?.lastSeq ?? 0) : 0
    repo.put(AUDIT_LOG_KEY, coreAppendAuditEntries<UserFact, AuditOp>(log, drafts, { at: this.clock(), keep: AUDIT_LOG_KEEP, watermark }))
  }

  /** `/memory history` — newest last; the last `limit` entries. */
  async getAuditLog(limit = 20): Promise<AuditEntry[]> {
    const log = (await this.repo.list<AuditEntry>(AUDIT_LOG_KEY))
    return log.slice(-limit)
  }

  /** `/memory undo <seq>` — restores the pre-image of one audit entry exactly, then appends an `undo` entry (the rule is the shared part's). */
  async undoAudit(seq: number, sessionId = 'undo'): Promise<{ ok: boolean; message: string }> {
    return this.core.undoAudit(seq, sessionId)
  }

  /** Durable + session facts for `sessionId`, plus the ready-to-splice system-prompt block (see the shared part's `loadFacts`). */
  async loadFacts(sessionId: string, opts: { record?: boolean } = {}): Promise<{ facts: UserFact[]; factsBlock: string; knownFactKeys: { key: string; text: string }[] }> {
    return this.core.loadFacts(sessionId, opts)
  }

  /** `/memory forget <n>` — removes the nth entry (over `loadFacts()`'s durable-first order) from whichever store(s) hold it; `erase` also scrubs the audit log. */
  async forgetFact(index: number, sessionId: string, erase = false): Promise<UserFact | undefined> {
    return this.core.forgetFact(index, sessionId, erase)
  }


  /**
   * reminderStore is cross-session durable (clearSession() never touches it, same tier as
   * DURABLE_FACTS_KEY) but, unlike facts, was never actually surfaced into context: a plain
   * conversational question about a previously-created reminder ("did I mention X earlier?") got
   * no grounding unless the model happened to call list_reminders itself — found via live
   * testing (a fresh /new session flatly denied any record of a reminder created in the prior
   * session, and separately claimed "I don't have access to other conversations" in the same
   * reply that a durable *fact* from that same prior session correctly informed). Only undone
   * reminders: a completed one is no longer something the user would expect the assistant to
   * "remember" as pending.
   */
  async loadActiveReminders(): Promise<{ activeReminders: ReminderRecord[]; remindersBlock: string }> {
    const activeReminders = (await this.reminderStore.list()).filter(r => !r.done)
    const remindersBlock = activeReminders.length > 0
      ? `\nExisting reminders:\n${activeReminders.slice(-FACT_CAP).map(r => `- ${r.rawText}`).join('\n')}`
      : ''
    return { activeReminders, remindersBlock }
  }

  /** Captures this turn's facts (see the shared part's `recordFacts`: entry-time consistency check, retraction, corroboration, keyed supersession). Callers must fold the returned contradictions into the turn's notice before it is finalized. */
  async recordFacts(
    sessionId: string,
    userMessage: string,
    statedFacts: StatedFact[],
    onUsage?: (usage: TokenUsage) => void,
  ): Promise<RecordFactsResult> {
    return this.core.recordFacts(sessionId, userMessage, statedFacts, onUsage)
  }

  /** Proposes consolidation and archive changes; applies NOTHING (staged). See the shared part's `runConsolidation` for the cost gate. */
  async runConsolidation(
    opts: { manual?: boolean; onUsage?: (usage: TokenUsage) => void } = {},
  ): Promise<{ status: 'disabled' | 'needs_audit_log' | 'busy' | 'skipped' | 'ran' | 'failed'; proposed: number; modelCalls: number; projectedChars?: number; usedChars?: number }> {
    return this.core.runConsolidation(opts)
  }


  async getConsolidationProposals(): Promise<ConsolidationProposal[]> {
    return (await this.repo.list<ConsolidationProposal>(CONSOLIDATION_PROPOSALS_KEY))
  }

  /** `/memory archive` — what staged forgetting has set aside. Nothing in it is deleted. */
  async getArchivedFacts(): Promise<UserFact[]> {
    return (await this.repo.list<UserFact>(ARCHIVED_FACTS_KEY))
  }

  /** `/memory consolidate dismiss <n>`: drops the proposal and remembers its signature so it is not raised again. */
  async dismissProposal(index: number): Promise<ConsolidationProposal | undefined> {
    return this.core.dismissProposal(index)
  }

  /** `/memory consolidate accept <n>`: the user's explicit yes; applies one staged proposal as one audit group (undo reverts it all). */
  async acceptProposal(index: number, sessionId = 'memory'): Promise<{ ok: boolean; message: string }> {
    return this.core.acceptProposal(index, sessionId)
  }

  /** `/memory archive restore <n>`: puts an archived entry back among the live facts (audited; undoable). */
  async restoreArchivedFact(listIndex: number, sessionId = 'memory'): Promise<UserFact | undefined> {
    return this.core.restoreArchivedFact(listIndex, sessionId)
  }

  /** `/memory confirm <n>` — promotes the nth pending entry to durable memory; the promotion-time contradiction check is advisory only. */
  async confirmPendingFact(index: number, onUsage?: (usage: TokenUsage) => void): Promise<PendingConfirmationOutcome | undefined> {
    return this.core.confirmPendingFact(index, onUsage)
  }

  /** `/memory reject <n>` — removes the nth pending entry and records it as rejected (`user_explicit`). */
  async rejectPendingFact(index: number): Promise<PendingFact | undefined> {
    return this.core.rejectPendingFact(index)
  }

  /** `/memory confirm <category>` — bulk-confirms every pending entry in one category (one check per fact; each moves on its own). */
  async confirmPendingCategory(category: FactCategory, onUsage?: (usage: TokenUsage) => void): Promise<PendingConfirmationOutcome[]> {
    return this.core.confirmPendingCategory(category, onUsage)
  }

  /** `/memory reject <category>` — bulk-rejects every pending entry in one category. */
  async rejectPendingCategory(category: FactCategory): Promise<PendingFact[]> {
    return this.core.rejectPendingCategory(category)
  }


  /**
   * Read-only snapshot of what this session/assistant has learned: durable facts extracted
   * from the user's own messages, reminders created so far, pending-confirmation guesses, and the
   * real content (not just counts) of the learning-layer `ExperienceStore` — strategy weights in
   * full, and the 20 most recently learned decompositions/recovery sequences (see
   * MEMORY_SUMMARY_PREVIEW_LIMIT). Use `exportMemory()` for the full, unbounded contents. Used by
   * `/memory`.
   */
  async getMemorySummary(sessionId: string): Promise<MemorySummary> {
    const { facts } = await this.loadFacts(sessionId, { record: false })
    const reminders = await this.reminderStore.list()
    const pending = (await this.repo.list<PendingFact>(PENDING_CONFIRMATION_KEY))
    const experienceData = this.experienceStore.toJSON()
    return {
      facts,
      reminders,
      pending,
      experience: {
        strategyWeights: experienceData.strategy_weights,
        decompositions: experienceData.decompositions.slice(-MEMORY_SUMMARY_PREVIEW_LIMIT).reverse(),
        recoverySequences: experienceData.recovery_sequences.slice(-MEMORY_SUMMARY_PREVIEW_LIMIT).reverse(),
      },
    }
  }

  /**
   * Full, unbounded snapshot of everything learned so far — every ExperienceStore category
   * (not just the 20-entry preview `getMemorySummary()` bounds for terminal display) plus
   * facts/reminders/pending-confirmation, as plain JSON. Read-only: this adds no corresponding
   * import path, so a user cannot hand-edit the result and load it back in. Used by `/memory
   * export`.
   */
  async exportMemory(sessionId: string): Promise<MemoryExport> {
    const summary = await this.getMemorySummary(sessionId)
    return {
      exportedAt: this.clock(),
      facts: summary.facts,
      reminders: summary.reminders,
      pending: summary.pending,
      experience: this.experienceStore.toJSON(),
      digests: await this.digests.exportAll(),
      retired: await this.listArchive(),
      audit: withholdForgotten(await this.getAuditLog(Number.MAX_SAFE_INTEGER)),
      governance: { mode: this.writeMode(), off: await this.isMemoryOff() },
    }
  }

  /** What the most recent turn's facts block contained (undefined before the first turn). Set only by the turn path, never by read-only views. */
  getLastInjection(): MemoryInjection | undefined {
    return this.lastInjection
  }

  /** `/memory archive`: entries a keyed update replaced, newest first. M5 EXTENSION POINT: its archive store joins here (and in `exportMemory`) when it exists. */
  async listArchive(): Promise<UserFact[]> {
    const retired = (await this.repo.list<UserFact>(RETIRED_FACTS_KEY))
    // M5's set-aside store (restorable) comes first, then M6's replaced entries newest first; `restore`/`forget` index this one list.
    return [...(await this.getArchivedFacts()), ...[...retired].reverse()]
  }

  /** Strips one fact's images from the audit log (entries stay, marked `erased`); a transaction of its own when none is given. */
  private async eraseFromAuditLog(fact: UserFact, repo?: MemoryTransaction): Promise<void> {
    return this.core.eraseFromAuditLog(fact, repo)
  }

  /** `/memory archive forget <n>`: permanently erases one archived entry (index over `listArchive()`), including its pre-images in the audit log. */
  async forgetArchived(index: number): Promise<UserFact | undefined> {
    return this.core.forgetArchived(index)
  }


  /** Read-only health snapshot (`/doctor`, memory panel). Never touches usage counters or the last-injection record. */
  async getMemoryStatus(sessionId: string): Promise<MemoryStatus> {
    const { facts } = await this.loadFacts(sessionId, { record: false })
    const project = this.currentProject()
    const live = facts.filter((f) => !f.retiredAt && (f.project === undefined || f.project === project))
    const pending = (await this.repo.list<PendingFact>(PENDING_CONFIRMATION_KEY))
    const audit = (await this.repo.list<AuditEntry>(AUDIT_LOG_KEY))
    const consolidation = (await this.memory.get(CONSOLIDATION_STATE_KEY)) as { lastSeq?: number; at?: string } | undefined
    return {
      mode: this.writeMode(),
      off: await this.isMemoryOff(),
      budgetedRender: memoryBudgetedRenderEnabled(),
      budgetChars: this.memoryBudgetChars(),
      storeChars: live.reduce((n, f) => n + factLine(f).length + 1, 0),
      liveFacts: live.length,
      pending: pending.length,
      flaggedPending: pending.filter((f) => f.flagged).length,
      retired: (await this.repo.list<UserFact>(RETIRED_FACTS_KEY)).length,
      auditEnabled: memoryAuditLogEnabled(),
      auditEntries: audit.length,
      lastConsolidatedSeq: consolidation?.lastSeq,
      lastConsolidationAt: consolidation?.at,
      lastInjection: this.lastInjection,
    }
  }

  /** M3 (D4): `/memory forget digest <id>` or, with no id, every digest. Returns how many were removed. */
  async forgetDigests(id?: string): Promise<number> {
    return this.digests.forget(id)
  }

  /** M3: read-only digest reader over the same store the recall tool uses. */
  get digests(): DigestStore {
    return (this.digestStoreInstance ??= new DigestStore(this.memory))
  }

  /** Token usage of the most recent digest/flush calls made by this service (cost per session edge). */
  digestUsage = { inputTokens: 0, outputTokens: 0, costUsd: 0 }

  private trackDigestUsage = (usage: TokenUsage): void => {
    this.digestUsage = {
      inputTokens: this.digestUsage.inputTokens + usage.inputTokens,
      outputTokens: this.digestUsage.outputTokens + usage.outputTokens,
      costUsd: this.digestUsage.costUsd + (usage.costUsd ?? 0),
    }
  }

  /**
   * M3 session-edge digest (`/new`, exit). One bounded call, fail-open: any failure leaves the previous digest (if any)
   * untouched. Skipped when the conversation has no user message. Output is judged and redacted by `admitCandidate`
   * (see episodic-digest.ts) and stored at `episodic:<id>`; it never touches durable facts. Callers gate on
   * `episodicDigestEnabled()`; never call from inside a turn.
   */
  async writeSessionDigest(sessionId: string, transcript: ChatMessage[], onUsage?: (usage: TokenUsage) => void): Promise<SessionDigest | null> {
    if (!transcript.some((m) => m.role === 'user')) return null
    // M6: `/memory off` stops digests too (no LLM spend, no write).
    if (await this.isMemoryOff()) return null
    try {
      const result = await writeDigest(this.memory, this.llmClient, { sessionId, messages: transcript, extractFacts: false }, this.model(), (u) => { this.trackDigestUsage(u); onUsage?.(u) })
      return result?.digest ?? null
    } catch {
      return null
    }
  }

  /** M3: ends the conversation's digest identity so the next conversation under the same session id gets a new digest. Call after `writeSessionDigest`. */
  async endDigestConversation(sessionId: string): Promise<void> {
    await endConversation(this.memory, sessionId)
  }

  /**
   * M3 pre-compaction flush: called with exactly the messages compaction is about to drop. One call extracts candidate
   * facts and a digest delta (folded into the conversation's digest). Candidates are judged by `admitCandidate` and go
   * to the pending queue only, never durable. Fail-open: returns 0 on any failure and compaction proceeds regardless.
   */
  async flushBeforeCompaction(sessionId: string, older: ChatMessage[], onUsage?: (usage: TokenUsage) => void): Promise<number> {
    // An earlier compaction's summary message was already flushed when it was made; do not re-read it.
    const messages = older.filter((m) => !m.content.startsWith(SUMMARY_HEADER))
    if (!messages.some((m) => m.role === 'user')) return 0
    if (await this.isMemoryOff()) return 0
    try {
      const result = await writeDigest(this.memory, this.llmClient, { sessionId, messages, extractFacts: true }, this.model(), (u) => { this.trackDigestUsage(u); onUsage?.(u) })
      if (!result) return 0
      return await this.queueFlushCandidates(sessionId, result.facts)
    } catch {
      return 0
    }
  }

  /** Judges flush candidates and queues the survivors through the one cross-turn entry point (the rule is the shared part's). */
  private async queueFlushCandidates(sessionId: string, candidates: UserFact[]): Promise<number> {
    return this.core.queueFlushCandidates(sessionId, candidates)
  }
}
