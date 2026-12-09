// The pure core of fact memory: what a stored fact is, where a candidate may land, what a keyed fact replaces, how
// facts are rendered under a character budget, and how changes are recorded with pre-images. No clock, no ids and no
// storage of its own: times and writer names come in as arguments, and storage is a port the app supplies
// (list/put on its own store). The app keeps what is bound to its own types (extraction, tiers, classifier).
//
// The rules are pinned by the conformance tests in packages/aielia/src/memory-core-conformance.test.ts (the Python twin they were
// once compared with was deleted on 2026-12-09).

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

// ── status, migration, tier and reliability (structural: they read bits, never wording) ──

/** The classifier's confidence for display: a fact with no gradient (user-asserted, observed, externally verified) is exactly as certain as a stated fact gets, so it shows `high`. Never used for promotion or tier logic, which read `confidence` directly. */
export function certaintyLabel<C extends string>(fact: { confidence?: C }): C | 'high' {
  return fact.confidence ?? 'high'
}

/** What to say next to a remembered fact that is not stored: held for confirmation, or kept for this conversation only. A stored (durable) fact needs no note: undefined. */
export function factStatusLabel(fact: { text: string; durable: boolean }, pending: readonly { text: string }[] = []): string | undefined {
  if (pending.some((p) => p.text === fact.text)) return 'not saved yet: waiting in Pending confirmation'
  if (!fact.durable) return 'this conversation only, not saved'
  return undefined
}

/** A fact read back from disk: a blank key is dropped, and one written before facts carried a `source` reads as user-asserted (it came from the lexical pass or the old auto-trusted path), without demoting one already `durable`. */
export function migrateFact<T extends { key?: string; source?: string }>(fact: T): T {
  const keyed = withoutBlankKey(fact)
  return keyed.source ? keyed : { ...keyed, source: 'user_asserted' }
}

export type FactTier = 'episodic' | 'semantic' | 'preference' | 'identity'

/**
 * The durable tier a fact lands in. A non-user origin, an observed claim and a model guess that is not both durable and high
 * confidence stay `episodic`. Otherwise a durable fact goes by the classifier's `category` (identity, preference, else semantic);
 * one with no category asks `byText` (the app's own reading of its wording, if it has one); everything else is `semantic`.
 * Total: every fact maps to exactly one tier.
 */
export function landingTier(fact: { origin?: string; source: string; durable: boolean; confidence?: string; category?: string; text: string }, byText?: (text: string) => FactTier | undefined): FactTier {
  if (fact.origin !== undefined && fact.origin !== 'user') return 'episodic'
  if (fact.source === 'observed') return 'episodic'
  if (fact.source === 'model_inferred' && !(fact.durable && fact.confidence === 'high')) return 'episodic'
  if (fact.durable) {
    if (fact.category !== undefined) {
      if (fact.category === 'identity') return 'identity'
      if (fact.category === 'preference') return 'preference'
      return 'semantic'
    }
    return byText?.(fact.text) ?? 'semantic'
  }
  return 'semantic'
}

/** The reliability a world model gives this fact's belief: HIGH for a user-stated or externally verified fact and for a guess that cleared the durable + high-confidence bar; MEDIUM otherwise, so an unconfirmed guess never reads as established. */
export function factReliability(fact: { source: string; durable: boolean; confidence?: string }): 'HIGH' | 'MEDIUM' {
  if (fact.source === 'model_inferred') return fact.durable && fact.confidence === 'high' ? 'HIGH' : 'MEDIUM'
  return fact.source === 'user_asserted' || fact.source === 'externally_verified' ? 'HIGH' : 'MEDIUM'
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

// ── known keys, undo and proposals (pure: lists in, lists out) ──

/** Live keyed durable facts as `{key, text}`, newest first, one per key, capped: what the classifier is shown so a changed attribute reuses its stored key instead of a variant that would miss supersession. */
export function knownFactKeys(durable: readonly { key?: string; text: string; retiredAt?: string }[], limit = 30): { key: string; text: string }[] {
  const seen = new Set<string>()
  const out: { key: string; text: string }[] = []
  for (const f of [...durable].reverse()) {
    if (!f.key || f.retiredAt || seen.has(f.key)) continue
    seen.add(f.key)
    out.push({ key: f.key, text: f.text })
    if (out.length >= limit) break
  }
  return out
}

/** The id a consolidation proposal is remembered by once dismissed, so it is not raised again. */
export function proposalSignature(kind: string, ids: readonly string[], text?: string): string {
  return `${kind}|${[...ids].sort().join('||')}|${text ?? ''}`
}

export type UndoStore = 'durable' | 'pending' | 'archive' | 'retired' | 'rejected'

/** What undoing one audit entry changes: lists to write (null removes the list, so an undo of the change that created a side store leaves it absent, not empty) and the durable list to commit when the entry concerned it. */
export interface UndoPlan<F> {
  writes: { store: Exclude<UndoStore, 'durable'>; value: unknown[] | null }[]
  nextDurable: F[]
}

/**
 * The lists after undoing `entry` (restores its pre-image exactly and removes what it added). Reads the lists it needs through
 * `read`, in a fixed order; nothing is written. A `rejected` list is rows with their own shape, so `rejectedWithout` removes the
 * one a `reject` entry made. `migrate` is the app's read-back rule for durable rows.
 */
export async function planUndoEntry<F extends { text: string; extractedAt: string; retiredAt?: string }>(
  entry: AuditEntryOf<F>,
  read: (store: UndoStore) => Promise<F[]>,
  migrate: (f: F) => F,
  rejectedWithout: (text: string) => Promise<unknown[]>,
): Promise<UndoPlan<F>> {
  const strip = (f: F): F => { const { retiredAt: _r, ...rest } = f; return rest as F }
  const withoutFact = (list: F[], f?: F): F[] => (f ? list.filter((x) => !sameFact(x, f)) : list)
  const insertAt = (list: F[], f: F, index?: number): F[] => {
    if (index === undefined || index < 0 || index > list.length) return [...list, f]
    return [...list.slice(0, index), f, ...list.slice(index)]
  }
  const setOrClear = (store: Exclude<UndoStore, 'durable'>, list: F[]): UndoPlan<F>['writes'][number] => ({ store, value: list.length === 0 ? null : list })
  const writes: UndoPlan<F>['writes'] = []
  const durable = (await read('durable')).map(migrate)
  const pending = await read('pending')
  let nextDurable = durable
  if (entry.store === 'durable') {
    nextDurable = withoutFact(durable, entry.after)
    if (entry.op === 'restore') {
      // Undoing a restore puts the entry back in the archive.
      const archive = await read('archive')
      if (entry.before) writes.push({ store: 'archive', value: [...withoutFact(archive, entry.before), entry.before] })
    } else if (entry.before && entry.op !== 'confirm') {
      nextDurable = insertAt(withoutFact(nextDurable, entry.before), strip(entry.before), entry.index)
    }
    if (entry.op === 'replace' || entry.op === 'retire') writes.push(setOrClear('retired', withoutFact(await read('retired'), entry.before)))
    if (entry.op === 'archive') writes.push(setOrClear('archive', withoutFact(await read('archive'), entry.before)))
    if (entry.op === 'confirm' && entry.before) writes.push({ store: 'pending', value: [...withoutFact(pending, entry.before), entry.before] })
  } else if (entry.store === 'pending') {
    writes.push({ store: 'pending', value: entry.before ? [...withoutFact(pending, entry.before), entry.before] : withoutFact(pending, entry.after) })
    if (entry.op === 'reject' && entry.before) writes.push({ store: 'rejected', value: await rejectedWithout(entry.before.text) })
  }
  return { writes, nextDurable }
}

// ── a stated fact becoming a candidate ──

/** What the classifier says about one fact in a message (the fields a candidate is built from). */
export interface StatedFactShape {
  text: string
  durable: boolean
  confidence?: string
  category?: string
  key?: string
  evidence?: string
  containsSecret?: boolean
  redactedText?: string
  looksLikeInstruction?: boolean
}

/** One classifier-stated fact as a model-inferred candidate of this turn, still carrying its judgement for the write gate. A blank key is left off. */
export function candidateFromStatedFact<S extends StatedFactShape>(stated: S, at: string, turn: string): {
  text: string; extractedAt: string; sourceTurn: string; source: 'model_inferred'; durable: boolean; confidence: S['confidence']; category: S['category']
  key?: string; origin: 'user'; evidence?: string; judgement: FactJudgement
} {
  return {
    text: stated.text,
    extractedAt: at,
    sourceTurn: turn,
    source: 'model_inferred',
    durable: stated.durable,
    confidence: stated.confidence,
    category: stated.category,
    ...(stated.key?.trim() ? { key: stated.key } : {}),
    origin: 'user' as const,
    ...(stated.evidence ? { evidence: stated.evidence } : {}),
    judgement: { containsSecret: stated.containsSecret, redactedText: stated.redactedText, looksLikeInstruction: stated.looksLikeInstruction },
  }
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
