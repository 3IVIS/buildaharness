import type { ExperienceStore, StrategyWeightKey, DecompositionEntry, RecoverySequenceEntry, ExperienceStoreData, ExternalContradictionInput } from '@buildaharness/harness'
import {
  ForgottenFacts,
  admitCandidate as coreAdmitCandidate, excludeInjectedBlock as coreExcludeInjectedBlock, renderFactsBlock as coreRenderFactsBlock, buildTurnFactsWith,
  candidateFromStatedFact,
  FactMemoryService, FactMemoryFacade, FactMemoryWiring, FactEventTransaction, FactSessionDigests, flagDefaultOn, flagDefaultOff,
  type AdmitDecision as CoreAdmitDecision, type RenderedFacts as CoreRenderedFacts,
  activeRemindersView } from '@buildaharness/runtime'
import type { MemoryAdapter, ReminderStore, ReminderRecord, ILLMClient } from '@buildaharness/runtime'
import { explicitEnvOverride } from './layer-policy-wiring.js'
import type { MemoryImport } from './import-files.js'
import { migrateFact, tierForFact, isKnowledgeTier, type UserFact } from './fact-extraction.js'
import { checkForContradictions, semanticContradictionEnabled, type Corroboration } from './contradiction-checker.js'
import { DigestStore, writeDigest, endConversation, type SessionDigest } from './episodic-digest.js'
import { SUMMARY_HEADER, factId } from '@buildaharness/runtime'
import type { ChatMessage, TokenUsage } from '@buildaharness/runtime'
import type { StatedFact, FactCategory, } from './turn-intent-classifier.js'
import { eventFromAudit, MEMORY_EVENTS_KEY, MEMORY_EVENTS_KEEP, type MemoryEventDraft } from './memory-events.js'
import { KeyValueFactRepository, type FactRepository } from '@buildaharness/runtime'
import { withMemoryWriteLock } from './memory-write-lock.js'
import { DEFAULT_MEMORY_WRITE_MODE, type MemoryWriteMode, type CrossTurnWriter } from './memory-governance.js'
import {
  memoryConsolidationEnabled, memoryRetentionDays, proposeConsolidationOps, findArchiveCandidates,
  type ConsolidationProposal,
} from './memory-consolidation.js'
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

/**
 * `AUDIT_MEMORY_BUDGETED_RENDER` gate (M1 of the agent memory framework plan). Gates budgeted/
 * priority rendering, keyed supersession and usage fields. `=0`/`off` restores `slice(-FACT_CAP)`
 * and append-only writes. Default **ON** (M7 corrections scenario, 2 of 2 seeds: lexicalOff FAIL, memoryM12On PASS);
 * `0`/`false`/`off`/`no`/`disabled` restores the legacy path. Read fresh each call; this is the one read point.
 */
export function memoryBudgetedRenderEnabled(env?: Record<string, string | undefined>): boolean {
  return flagDefaultOn('AUDIT_MEMORY_BUDGETED_RENDER', env)
}

/** `AUDIT_MEMORY_WRITE_GATE`: semantic secret redaction + injection judgement before promotion, failing closed. Default OFF until the real-model pilot (plan defaults rule); `1/true/on/yes/enabled` enables. */
export function memoryWriteGateEnabled(env?: Record<string, string | undefined>): boolean {
  return flagDefaultOff('AUDIT_MEMORY_WRITE_GATE', env)
}

/** `AUDIT_MEMORY_AUDIT_LOG`: append-only `memory:audit`. Default OFF until the pilot; `=0` restores the unlogged path. */
export function memoryAuditLogEnabled(env?: Record<string, string | undefined>): boolean {
  return flagDefaultOff('AUDIT_MEMORY_AUDIT_LOG', env)
}

/** `AUDIT_MEMORY_EVENTS`: metadata-only transition events (kind, reason code, source refs, ids; no fact text unless the audit log is on). Default ON; `=0`/`off` restores no events. */
export function memoryEventsEnabled(env?: Record<string, string | undefined>): boolean {
  return flagDefaultOn('AUDIT_MEMORY_EVENTS', env)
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
  return flagDefaultOn('AUDIT_MODEL_INFERRED_FACTS', env)
}

/**
 * The facts of one turn that `recordFacts()` writes to the fact stores: the classifier's stated facts, when the model-inferred path is on.
 * Exposed so a caller can seed `HarnessRunParams.currentTurnFacts` (harness-bridge.ts's `factExtractor`) with the identical list, so a same-turn
 * fact is visible to contradiction detection. Two independent calls with the same arguments (one to build a harness run's currentTurnFacts
 * before the run, one inside `recordFacts()` after it) each stamp their own `extractedAt` — harmless, since neither result is compared with the
 * other by identity. `_userMessage` is not read (no word pass runs on the message any more); it stays so callers keep one signature.
 */
export function buildTurnFacts(sessionId: string, _userMessage: string, statedFacts: StatedFact[], policyEnabled: boolean = true, now: () => string = () => new Date().toISOString()): UserFact[] {
  // The single AUDIT_MODEL_INFERRED_FACTS read: every path a `model_inferred` fact takes into the stores, the prompt or the harness's currentTurnFacts goes through
  // here, so dropping them (and only here) leaves the classifier call untouched. An explicit value wins over the layer policy's verdict (AL8a).
  return buildTurnFactsWith<UserFact, StatedFact>(
    { fromStated: candidateFromStatedFact, modelInferredOn: (policy) => (explicitEnvOverride('AUDIT_MODEL_INFERRED_FACTS') ?? policy) && modelInferredFactsEnabled(), now },
    sessionId, statedFacts, policyEnabled,
  )
}

/** One memory operation: its pending writes, and the events to hand to the sinks once those writes have landed. */
class MemoryTransaction extends FactEventTransaction {}

/**
 * Owns fact/reminder/experience reads that feed each turn's system prompt, fact capture, and the
 * `/memory`/`/memory export` read-only snapshots. The public methods that only delegate (record, stage, consolidate, confirm,
 * undo, forget, load, digests) are the shared `FactMemoryFacade`; this class keeps the app's types, stores, flags, the single
 * durable commit point and the snapshots over its experience store.
 */
export class MemoryService extends FactMemoryFacade<UserFact, StatedFact, ExternalContradictionInput, Corroboration, MemoryTransaction, AuditOp, DigestStore, PendingFact, ConsolidationProposal> {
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
    super()
    this.repo = new KeyValueFactRepository(memory)
    // Transactions, the event funnel, the audit-log append and the session-edge digests are the shared wiring part; the single
    // durable commit point (commitDurable) and the audit funnel (appendAudit) stay below, where the structural tests pin them.
    const wiring = new FactMemoryWiring<UserFact, AuditOp, MemoryTransaction>({
      repo: this.repo, raw: memory, lock: withMemoryWriteLock, makeTransaction: (repo) => new MemoryTransaction(repo), clock: () => this.clock(),
      keys: { audit: AUDIT_LOG_KEY, events: MEMORY_EVENTS_KEY, consolidationState: CONSOLIDATION_STATE_KEY },
      auditKeep: AUDIT_LOG_KEEP, eventsKeep: MEMORY_EVENTS_KEEP, eventsStored: () => memoryEventsEnabled(),
    })
    const digestWiring = new FactSessionDigests<UserFact, DigestStore>({
      isMemoryOff: () => this.isMemoryOff(),
      makeStore: () => new DigestStore(this.memory),
      write: async (args, onUsage) =>
        writeDigest(this.memory, this.llmClient, { ...args, messages: await this.forgotten.visible(args.messages) }, this.model(), onUsage, this.forgotten.screen(onUsage)),
      end: (sessionId) => endConversation(this.memory, sessionId),
      queueCandidates: (sessionId, candidates) => this.queueFlushCandidates(sessionId, candidates),
      summaryHeader: SUMMARY_HEADER,
    })
    this.forgotten = new ForgottenFacts({
      raw: memory, lock: withMemoryWriteLock, llm: llmClient, model: () => this.model(),
      currentFacts: async () => (await this.getDurableFacts()).map((f) => f.text),
      digests: {
        exportAll: () => this.digests.exportAll(),
        put: (d) => this.digests.put(d),
        forget: (id) => this.digests.forget(id),
      },
      conversations: () => this.storedConversations(),
      pendingTexts: async () => (await this.core.pendingList<PendingFact>()).map((f) => f.text),
      dropPending: (texts) => this.core.dropPendingFacts(texts),
    })
    this.bindFactMemory({
      core: this.makeCore(), wiring, digests: digestWiring, repo: this.repo,
      keys: { durable: DURABLE_FACTS_KEY, proposals: CONSOLIDATION_PROPOSALS_KEY, archive: ARCHIVED_FACTS_KEY, retired: RETIRED_FACTS_KEY }, migrate: migrateFact,
      snapshots: {
        reminders: () => this.reminderStore.list(), experience: () => this.experienceStore.toJSON(), previewLimit: MEMORY_SUMMARY_PREVIEW_LIMIT,
        clock: () => this.clock(), writeMode: () => this.writeMode(), isMemoryOff: () => this.isMemoryOff(),
      },
    })
  }

  /** What the user asked to have forgotten, kept from coming back (the shared part). */
  protected readonly forgotten!: ForgottenFacts
  /** Every stored conversation, for `erase`; the assistant sets it (the store has no key listing). */
  storedConversations: () => Promise<ChatMessage[][]> = async () => []

  /** The messages a memory writer may read (an erased fact's are hidden). Call it on stored messages, before any rewriting of them. */
  visibleToMemory(messages: readonly ChatMessage[]): Promise<ChatMessage[]> {
    return this.forgotten.visible(messages)
  }

  /** The reviewer's proposals without the ones that give away something forgotten. */
  withoutForgotten<T extends { text?: string; evidence?: string }>(ops: readonly T[], onUsage?: (usage: TokenUsage) => void): Promise<T[]> {
    return this.forgotten.keep(ops, (o) => [o.text ?? '', o.evidence ?? ''], onUsage)
  }

  override async forgetFact(index: number, sessionId: string, erase = false): Promise<UserFact | undefined> {
    const fact = await super.forgetFact(index, sessionId, erase)
    if (fact) await this.forgotten.forget({ id: factId(fact), text: fact.text }, erase)
    return fact
  }

  override async forgetArchived(index: number): Promise<UserFact | undefined> {
    const fact = await super.forgetArchived(index)
    if (fact) await this.forgotten.forget({ id: factId(fact), text: fact.text }, true)
    return fact
  }

  override async undoAudit(seq: number, sessionId = 'undo'): Promise<{ ok: boolean; message: string }> {
    const entry = (await this.getAuditLog(Number.MAX_SAFE_INTEGER)).find((e) => e.seq === seq)
    const result = await super.undoAudit(seq, sessionId)
    if (result.ok && entry?.writer === 'forget' && entry.before) await this.forgotten.restore(factId(entry.before))
    return result
  }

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
  private transaction<T>(task: (repo: MemoryTransaction) => Promise<T>): Promise<T> {
    return this.wiring.transaction(task)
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

  /**
   * Brings a memory export back (`parseMemoryImport`), after the person has seen what is in it. Nothing already held is added twice;
   * saved facts go through the one durable writer, so each is in the history and can be undone; waiting facts wait again.
   */
  async importMemory(data: MemoryImport): Promise<{ status: 'blocked' } | { status: 'done'; facts: number; pending: number; reminders: number }> {
    if (await this.isMemoryOff()) return { status: 'blocked' }
    const added = await this.transaction(async (repo) => {
      const durable = (await repo.list<UserFact>(DURABLE_FACTS_KEY)).map(migrateFact)
      const waiting = await repo.list<PendingFact>(PENDING_CONFIRMATION_KEY)
      const held = new Set([...durable, ...waiting].map((f) => f.text))
      const fresh = <F extends UserFact>(facts: F[]): F[] => facts.filter((f) => !held.has(f.text) && Boolean(held.add(f.text)))
      const facts = fresh(data.facts)
      const pending = fresh(data.pending)
      if (facts.length > 0) await this.commitDurable(repo, [...durable, ...facts], facts.map((f) => ({ op: 'add', factId: factId(f), after: f, store: 'durable', writer: 'import', turn: 'import' })))
      if (pending.length > 0) repo.put(PENDING_CONFIRMATION_KEY, [...waiting, ...pending])
      return { facts: facts.length, pending: pending.length }
    })
    const existing = new Set((await this.reminderStore.list()).map((r) => `${r.rawText}|${r.dueAt}`))
    let reminders = 0
    for (const r of data.reminders) {
      if (existing.has(`${r.rawText}|${r.dueAt}`)) continue
      await this.reminderStore.create(r.rawText, r.dueAt)
      existing.add(`${r.rawText}|${r.dueAt}`)
      reminders++
    }
    return { status: 'done', ...added, reminders }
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

  /** Stamps seq/at and adds the events to the stored log (when `AUDIT_MEMORY_EVENTS` is on); `transaction()` hands them to the extra sinks once the commit has landed. */
  private async emitEvents(drafts: MemoryEventDraft[], repo: MemoryTransaction): Promise<void> {
    return this.wiring.emitEvents(drafts, repo)
  }

  /** `repo` joins the caller's transaction; without it the append is a transaction of its own. */
  private async appendAudit(drafts: AuditDraft[], repo?: MemoryTransaction): Promise<void> {
    if (drafts.length === 0) return
    if (!repo) return this.transaction((own) => this.appendAudit(drafts, own))
    // Every writer reaches here (commitDurable included), so every change to memory also emits its event.
    await this.emitEvents(drafts.map((d) => eventFromAudit(d, memoryAuditLogEnabled())), repo)
    if (!memoryAuditLogEnabled()) return
    await this.wiring.appendAuditEntries(drafts, repo)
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
    return activeRemindersView(await this.reminderStore.list(), FACT_CAP)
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
    return this.memorySummary<MemorySummary>(sessionId)
  }

  /**
   * Full, unbounded snapshot of everything learned so far — every ExperienceStore category
   * (not just the 20-entry preview `getMemorySummary()` bounds for terminal display) plus
   * facts/reminders/pending-confirmation, as plain JSON. Read-only: this adds no corresponding
   * import path, so a user cannot hand-edit the result and load it back in. Used by `/memory
   * export`.
   */
  async exportMemory(sessionId: string): Promise<MemoryExport> {
    return this.memoryExport<MemoryExport>(sessionId)
  }

  /** `/memory archive`: entries a keyed update replaced, newest first. M5 EXTENSION POINT: its archive store joins here (and in `exportMemory`) when it exists. */
  async listArchive(): Promise<UserFact[]> {
    return super.listArchive()
  }

  /** Strips one fact's images from the audit log (entries stay, marked `erased`); a transaction of its own when none is given. */
  private async eraseFromAuditLog(fact: UserFact, repo?: MemoryTransaction): Promise<void> {
    return this.core.eraseFromAuditLog(fact, repo)
  }

  /** Judges flush candidates and queues the survivors through the one cross-turn entry point (the rule is the shared part's). */
  protected async queueFlushCandidates(sessionId: string, candidates: UserFact[]): Promise<number> {
    return this.core.queueFlushCandidates(sessionId, candidates)
  }
}
