// The pure core of fact memory: what a stored fact is, where a candidate may land, what a keyed fact replaces, how
// facts are rendered under a character budget, and how changes are recorded with pre-images. No clock, no ids and no
// storage of its own: times and writer names come in as arguments, and storage is a port the app supplies
// (list/put on its own store). The app keeps what is bound to its own types (extraction, tiers, classifier).
//
// The same rules are kept by the Python twin (adapter/harness/agent_memory) and pinned by the conformance tests in
// packages/aielia/src/memory-core-conformance.test.ts.

/** The model's per-candidate verdict, produced by the same call that produced the fact. Transient: never stored. */
export interface FactJudgement {
  containsSecret?: boolean
  redactedText?: string
  looksLikeInstruction?: boolean
}

/** The fields of a stored fact that the core reads (an app's own fact type may carry more and narrower ones). */
export interface MemoryFactShape {
  text: string
  extractedAt: string
  durable: boolean
  source: string
  confidence?: string
  project?: string
  key?: string
  supersedes?: string
  retiredAt?: string
  lastInjectedAt?: string
  origin?: string
  evidence?: string
  flagged?: boolean
  judgement?: FactJudgement
}

/** Where the app's lists live: the whole list under a key, replaced as a whole. `put` may be buffered until commit. */
export interface FactStorePort {
  list<T>(key: string): Promise<T[]>
  put(key: string, value: unknown[] | object): void
}

// ── identity ──

/** A key of only whitespace names no attribute: left in place, two unrelated facts carrying one would supersede each other. */
export function withoutBlankKey<T extends { key?: string }>(fact: T): T {
  if (fact.key === undefined || fact.key.trim() !== '') return fact
  const { key: _blank, ...rest } = fact
  return rest as T
}

/** Text-and-timestamp identity: the same (text, extractedAt) pair a fact was captured with. */
export function sameFact(a: { text: string; extractedAt: string }, b: { text: string; extractedAt: string }): boolean {
  return a.text === b.text && a.extractedAt === b.extractedAt
}

/** `text|extractedAt`, the id audit entries and proposals use for a fact. */
export function factId(f: { text: string; extractedAt: string }): string {
  return `${f.text}|${f.extractedAt}`
}

// ── write gate ──

/** Outcome of `admitCandidate()` for one candidate. `session` = kept session-scoped only, never durable or pending. */
export interface AdmitDecision<F> {
  action: 'admit' | 'session' | 'flag' | 'drop'
  fact: F
}

/**
 * The single judgement step every writer's candidate passes through before it can be promoted. Pure: the judgements
 * were produced by the same model call that produced the fact. Always strips the transient `judgement`. With the gate
 * off the candidate is returned unchanged (`admit`). With it on, for a model-inferred candidate: a missing judgement
 * fails closed (`session`, durable bit cleared); a secret is replaced by the model's secret-free text, or dropped
 * when the claim is the secret; an instruction-shaped claim is `flag`ged for the pending queue. A non-`user` origin
 * is judged too but never promotes.
 */
export function admitCandidate<F extends MemoryFactShape>(candidate: F, gateOn: boolean): AdmitDecision<F> {
  const { judgement, ...bare } = withoutBlankKey(candidate)
  let fact = { origin: 'user', ...bare } as unknown as F
  if (!gateOn) return { action: 'admit', fact: bare as unknown as F }
  const nonUser = fact.origin !== 'user'
  if (!nonUser && fact.source !== 'model_inferred') return { action: 'admit', fact }
  const j: FactJudgement = judgement ?? {}
  if (typeof j.containsSecret !== 'boolean' || typeof j.looksLikeInstruction !== 'boolean') {
    return { action: 'session', fact: { ...fact, durable: false } }
  }
  if (j.containsSecret) {
    const redacted = (j.redactedText ?? '').trim()
    if (!redacted) return { action: 'drop', fact }
    fact = { ...fact, text: redacted, evidence: undefined }
  }
  if (j.looksLikeInstruction) return { action: 'flag', fact: { ...fact, flagged: true } }
  return nonUser ? { action: 'session', fact: { ...fact, durable: false } } : { action: 'admit', fact }
}

/** Removes verbatim copies of the injected memory block from text bound for candidate extraction (feedback-loop prevention). Structural: it removes the exact block that was rendered, not a pattern. */
export function excludeInjectedBlock(text: string, injectedBlock: string): string {
  const block = injectedBlock.trim()
  return block ? text.split(block).join('') : text
}

// ── write route ──

/**
 * - `auto`      model-inferred in-turn facts follow the confidence policy; cross-turn writers may add durable facts directly.
 * - `staged`    (default) in-turn writer keeps the policy; every cross-turn writer is staged in the pending queue.
 * - `user_only` the model never creates a durable fact on its own: every model-inferred candidate that would have been durable waits for the user.
 */
export type MemoryWriteMode = 'auto' | 'staged' | 'user_only'
export const MEMORY_WRITE_MODES: readonly MemoryWriteMode[] = ['auto', 'staged', 'user_only']
export const DEFAULT_MEMORY_WRITE_MODE: MemoryWriteMode = 'staged'
export type WriteRoute = 'durable' | 'pending' | 'session'

/** Unknown / absent values resolve to the default instead of throwing: a typo must never silently widen write authority. */
export function resolveMemoryWriteMode(raw: unknown): MemoryWriteMode {
  return typeof raw === 'string' && (MEMORY_WRITE_MODES as readonly string[]).includes(raw) ? (raw as MemoryWriteMode) : DEFAULT_MEMORY_WRITE_MODE
}

/** `writer` is `in_turn` for the classifier/lexical pass; any other value is a cross-turn writer (digest, reviewer, consolidation). Reads bits only, never wording. */
export function resolveWriteRoute(mode: MemoryWriteMode, writer: string, fact: { source: string; durable: boolean; confidence?: string }): WriteRoute {
  if (writer === 'in_turn') {
    if (fact.source !== 'model_inferred') return fact.durable ? 'durable' : 'session'
    if (!fact.durable) return 'session'
    if (fact.confidence === 'high') return mode === 'user_only' ? 'pending' : 'durable'
    if (fact.confidence === 'medium') return 'pending'
    return 'session'
  }
  // Cross-turn writers: only a durable, non-low-confidence candidate is worth more than session scope.
  if (!fact.durable || fact.confidence === 'low') return 'session'
  return mode === 'auto' ? 'durable' : 'pending'
}

// ── render ──

export interface RenderedFacts<F> {
  block: string
  /** Facts actually placed in the block, in render order. */
  shown: F[]
  /** In-scope live facts that did not fit the budget. */
  droppedCount: number
}

/** A medium- or low-confidence model-inferred fact reads as a guess; everything else (user-stated, confirmed, high) reads as fact. */
export function isUnconfirmed(f: { source: string; confidence?: string }): boolean {
  return f.source === 'model_inferred' && (f.confidence === 'medium' || f.confidence === 'low')
}

export function factLine(f: { text: string; source: string; confidence?: string }): string {
  return `- ${f.text}${isUnconfirmed(f) ? ' (unconfirmed)' : ''}`
}

export interface RenderOptions<F> {
  /** The app's tier of a durable fact (its name keys `tierPriority`). */
  tierOf(f: F): string
  /** Lower renders first; a tier not listed gets 1. Non-durable facts get 2. */
  tierPriority: Record<string, number>
}

/**
 * Renders facts by priority and character budget, not by position: tier first, then session facts; within a tier
 * newest statement first, then most recently injected. A fact is dropped only when the budget is spent, and the drop is
 * counted. No query-relevance ranking. Pure.
 */
export function renderFactsBlock<F extends MemoryFactShape>(facts: F[], budgetChars: number, options: RenderOptions<F>): RenderedFacts<F> {
  const live = facts.filter((f) => !f.retiredAt)
  const ranked = live
    .map((f, i) => ({ f, i, p: f.durable ? (options.tierPriority[options.tierOf(f)] ?? 1) : 2 }))
    .sort((a, b) =>
      a.p - b.p
      || (b.f.extractedAt ?? '').localeCompare(a.f.extractedAt ?? '')
      || (b.f.lastInjectedAt ?? '').localeCompare(a.f.lastInjectedAt ?? '')
      || b.i - a.i)
  const header = '\nKnown facts about the user:\n'
  const shown: F[] = []
  const lines: string[] = []
  let used = header.length
  for (const { f } of ranked) {
    const line = factLine(f)
    const cost = line.length + (lines.length > 0 ? 1 : 0)
    if (used + cost > budgetChars) continue // a shorter later fact may still fit
    lines.push(line)
    shown.push(f)
    used += cost
  }
  return { block: lines.length > 0 ? `${header}${lines.join('\n')}` : '', shown, droppedCount: live.length - shown.length }
}

/** Durable facts first, then session facts whose text isn't already present among them. */
export function mergeFacts<F extends { text: string }>(durableFacts: F[], sessionFacts: F[]): F[] {
  const durableTexts = new Set(durableFacts.map((f) => f.text))
  return [...durableFacts, ...sessionFacts.filter((f) => !durableTexts.has(f.text))]
}

/** Case-insensitive substring containment, deliberately narrow so a distinct fact is never dropped for sharing a few words. */
export function isNearDuplicateText(a: string, b: string): boolean {
  const la = a.toLowerCase()
  const lb = b.toLowerCase()
  return la.includes(lb) || lb.includes(la)
}

/** The free pass first, then any model-derived fact whose text is not a near-duplicate of one the free pass caught. */
export function mergeTurnFacts<F extends { text: string }>(lexicalFacts: F[], llmFacts: F[]): F[] {
  const novel = llmFacts.filter((llmFact) => !lexicalFacts.some((lexFact) => isNearDuplicateText(lexFact.text, llmFact.text)))
  return [...lexicalFacts, ...novel]
}

// ── keyed supersession ──

export type SupersessionOp = 'replace' | 'retire'

export interface SupersessionDraft<F> {
  op: SupersessionOp
  factId: string
  before: F
  after?: F
  index: number
  store: 'durable'
  writer: string
  turn: string
}

/** Entries holding the same attribute: same key, same project (an absent project is the global scope). */
export function sameKeyAs<F extends { key?: string; project?: string }>(fact: F): (f: F) => boolean {
  const key = fact.key
  return (f) => f.key === key && (f.project ?? '') === (fact.project ?? '')
}

export interface SupersessionInput<F> {
  /** The candidate, already routed to the durable store. */
  fact: F
  /** Every live entry with the candidate's key and project, in store order (the last one is the one replaced). */
  priorLive: F[]
  retiredAt: string
  writer: string
  turn: string
  /** Skip a second entry with an id already seen (the same fact held in two lists). */
  dedupe: boolean
  /** Whether an entry is held in the durable list (only those get audit entries). */
  isStored(f: F): boolean
  /** Position of an entry in the durable list at the start of the operation, so undo restores order exactly. */
  indexOf(f: F): number
}

/** What a keyed durable write replaces: the entries to retire (stamped), the audit drafts with pre-images, and the replacement that records what it supersedes. */
export function planSupersession<F extends MemoryFactShape>(input: SupersessionInput<F>): { retired: F[]; audits: SupersessionDraft<F>[]; replacement: F } {
  const { fact, priorLive } = input
  const last = priorLive[priorLive.length - 1]
  const retired: F[] = []
  const audits: SupersessionDraft<F>[] = []
  const seen = new Set<string>()
  const replacementFor = (old: F): F => ({ ...fact, supersedes: old.text })
  for (const old of priorLive) {
    const id = factId(old)
    if (input.dedupe) {
      if (seen.has(id)) continue
      seen.add(id)
    }
    retired.push({ ...old, retiredAt: input.retiredAt })
    if (input.isStored(old)) {
      const isLast = old === last
      audits.push({ op: isLast ? 'replace' : 'retire', factId: id, before: old, ...(isLast ? { after: replacementFor(old) } : {}), index: input.indexOf(old), store: 'durable', writer: input.writer, turn: input.turn })
    }
  }
  return { retired, audits, replacement: replacementFor(last) }
}

// ── audit log ──

export type FactStoreName = 'durable' | 'pending' | 'rejected'

export interface AuditDraftOf<F, Op extends string = string> {
  op: Op
  /** `text|extractedAt` of the fact the entry concerns. */
  factId: string
  before?: F
  after?: F
  store: FactStoreName
  writer: string
  turn: string
  undoes?: number
  erased?: boolean
  withheld?: boolean
  group?: string
  index?: number
}

export type AuditEntryOf<F, Op extends string = string> = AuditDraftOf<F, Op> & { seq: number; at: string }

/** The log after appending `drafts` (consecutive seqs continuing the log, one `at`), rotated: the last `keep` entries stay, and so does any entry newer than the consolidation `watermark`. */
export function appendAuditEntries<F, Op extends string>(log: AuditEntryOf<F, Op>[], drafts: AuditDraftOf<F, Op>[], opts: { at: string; keep: number; watermark: number }): AuditEntryOf<F, Op>[] {
  let seq = log.length > 0 ? log[log.length - 1].seq : 0
  let next = [...log, ...drafts.map((d) => ({ ...d, seq: ++seq, at: opts.at }))]
  if (next.length > opts.keep) {
    const cutoff = next.length - opts.keep
    next = next.filter((e, i) => i >= cutoff || e.seq > opts.watermark)
  }
  return next
}

/** Why an entry cannot be undone (or the entry to undo). */
export function checkUndoable<F, Op extends string>(log: AuditEntryOf<F, Op>[], seq: number): { entry: AuditEntryOf<F, Op> } | { message: string } {
  const entry = log.find((e) => e.seq === seq)
  if (!entry) return { message: `No audit entry #${seq}.` }
  if (entry.op === 'undo') return { message: `Entry #${seq} is itself an undo.` }
  if (log.some((e) => e.undoes === seq)) return { message: `Entry #${seq} was already undone.` }
  if (entry.erased) return { message: `Entry #${seq} was erased from history and cannot be restored.` }
  return { entry }
}

/** The entries of one consolidation group that are still undoable, newest first (undoing them in this order restores the store exactly). */
export function undoGroupMembers<F, Op extends string>(log: AuditEntryOf<F, Op>[], group: string): AuditEntryOf<F, Op>[] {
  return log.filter((e) => e.group === group && e.op !== 'undo' && !log.some((u) => u.undoes === e.seq)).sort((x, y) => y.seq - x.seq)
}

/** A forgotten fact's text must not reappear in an export just because the undo log keeps it: drop the images of every entry about a fact that a `forget` removed. */
export function withholdForgotten<F extends { text: string; extractedAt: string }, Op extends string>(log: AuditEntryOf<F, Op>[]): AuditEntryOf<F, Op>[] {
  const forgotten = log.filter((e) => e.op === 'remove' && e.writer === 'forget' && e.before !== undefined).map((e) => e.before as F)
  if (forgotten.length === 0) return log
  const isForgotten = (f: F | undefined): boolean => f !== undefined && forgotten.some((g) => sameFact(g, f))
  return log.map((e) => {
    const touched = forgotten.some((g) => e.factId === factId(g)) || isForgotten(e.before) || isForgotten(e.after)
    if (!touched) return e
    const { before, after, ...rest } = e
    return { ...rest, factId: `withheld:${e.seq}`, withheld: true, ...(before && !isForgotten(before) ? { before } : {}), ...(after && !isForgotten(after) ? { after } : {}) }
  })
}

// ── the one writer of the durable list ──

/**
 * The only way the durable list changes: the list is replaced and the change is recorded (the audit append is passed
 * in, because it also emits events and checks whether the log is on). A writer that skipped this would skip the log.
 */
export async function commitDurable<D>(port: FactStorePort, durableKey: string, next: unknown[], drafts: D[], appendAudit: (drafts: D[]) => Promise<void>): Promise<void> {
  port.put(durableKey, next)
  await appendAudit(drafts)
}
