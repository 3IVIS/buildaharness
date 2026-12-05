// One record per memory transition: what changed, WHY (a closed, countable reason code) and which sources justified it. Pure: no
// I/O and no clock; the service builds events from the changes it makes and hands them to an `EventSink`. The vocabulary
// (kinds, reason codes, source types, deciders) is closed and is the one in spec/memory-core.json, which the Python twin shares;
// the app checks its generated lists against these unions at compile time.
//
// Privacy: an event holds ids and codes, never fact text, unless the caller asks for images. `factKey()` is a one-way id, so an
// event about a forgotten fact reveals nothing; `scrubForgotten()` also drops the quotes and images of every earlier event about it.

export type MemoryEventKind = 'promote' | 'decline' | 'correct' | 'contradict' | 'supersede' | 'retire' | 'forget' | 'expire' | 'restore' | 'recall'
export type ReasonCode =
  | 'user_stated' | 'user_corrected' | 'user_confirmed' | 'user_rejected' | 'inferred_high_conf' | 'inferred_pending_confirmation'
  | 'inferred_low_conf_session_only' | 'conflicts_with_fact' | 'superseded_by_newer' | 'explicit_forget' | 'retention_expired'
  | 'gate_blocked_secret' | 'gate_blocked_instruction' | 'duplicate'
export type SourceType = 'user_message' | 'assistant_message' | 'tool_result' | 'prior_fact' | 'user_command'
export type DecidedBy = 'user' | 'classifier' | 'reviewer' | 'consolidation' | 'rule'

export interface SourceRef {
  type: SourceType
  /** messageId | toolCallId | factKey | command name. */
  ref: string
  /** Short justification the reader sees; present only with images on, and removed when the fact is forgotten. */
  quote?: string
}

/** The fields of a fact an event reads (an app's own fact type may carry more). */
export interface EventFactShape {
  text: string
  extractedAt: string
  source: string
  sourceTurn: string
  evidence?: string
  key?: string
  confidence?: 'high' | 'medium' | 'low'
}

export interface MemoryEvent {
  seq: number
  at: string
  session: string
  turn: string
  kind: MemoryEventKind
  /** `factKey()` of the fact the event is about (the pre-image for a supersession). */
  factId: string
  /** `factKey()` of the replacement, for a supersession. */
  afterFactId?: string
  attributeKey?: string
  store?: 'durable' | 'pending' | 'rejected' | 'session'
  before?: { text: string } & Record<string, unknown>
  after?: { text: string } & Record<string, unknown>
  reason: ReasonCode
  sources: SourceRef[]
  decidedBy: DecidedBy
  confidence?: 'high' | 'medium' | 'low'
  group?: string
}
export type MemoryEventDraft = Omit<MemoryEvent, 'seq' | 'at'>

export interface EventSink {
  emit(events: MemoryEvent[]): void | Promise<void>
}

export class InMemoryEventSink implements EventSink {
  readonly events: MemoryEvent[] = []
  emit(events: MemoryEvent[]): void {
    this.events.push(...events)
  }
}

/** Stable, non-reversible id for a fact (FNV-1a over `text|extractedAt`): lets events point at a fact without carrying its words. */
export function factKey(fact: Pick<EventFactShape, 'text' | 'extractedAt'>): string {
  return keyOfFactId(`${fact.text}|${fact.extractedAt}`)
}

export function keyOfFactId(id: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return `f_${h.toString(16).padStart(8, '0')}`
}

/** The slice of an audit entry an event is derived from (structural, so this module never imports the service). */
export interface AuditLike<F extends EventFactShape = EventFactShape> {
  op: 'add' | 'replace' | 'retire' | 'remove' | 'confirm' | 'reject' | 'undo' | 'archive' | 'restore'
  factId: string
  before?: F
  after?: F
  store: 'durable' | 'pending' | 'rejected'
  writer: string
  turn: string
  group?: string
}

const QUOTE_MAX = 160

function decidedByFor(writer: string, fact: EventFactShape | undefined): MemoryEvent['decidedBy'] {
  if (writer === 'reviewer' || writer === 'consolidation') return writer
  if (writer.startsWith('confirm') || writer.startsWith('reject') || writer === 'forget' || writer.startsWith('undo') || writer.startsWith('archive')) return 'user'
  if (fact?.source === 'user_asserted') return 'rule'
  return 'classifier'
}

function sourcesFor(a: AuditLike, fact: EventFactShape | undefined, withImages: boolean): SourceRef[] {
  const out: SourceRef[] = []
  const decided = decidedByFor(a.writer, fact)
  if (decided === 'user' && !a.writer.startsWith('recordFacts')) out.push({ type: 'user_command', ref: a.writer })
  if (fact && !a.writer.startsWith('forget')) {
    const quote = withImages && fact.evidence ? fact.evidence.slice(0, QUOTE_MAX) : undefined
    out.push({ type: fact.source === 'observed' || fact.source === 'externally_verified' ? 'tool_result' : 'user_message', ref: fact.sourceTurn, ...(quote ? { quote } : {}) })
  }
  if (a.op === 'replace' || (a.op === 'retire' && a.writer.includes('supersede'))) {
    if (a.before) out.push({ type: 'prior_fact', ref: factKey(a.before) })
  }
  if (out.length === 0) out.push({ type: 'user_command', ref: a.writer })
  return out
}

/** Project one audit change onto its event: kind, reason, decider and sources, from the op, the writer and the fact's own provenance bits (never its wording). */
export function eventFromAudit(a: AuditLike<EventFactShape>, withImages: boolean): MemoryEventDraft {
  const fact = a.after ?? a.before
  const decidedBy = decidedByFor(a.writer, fact)
  let kind: MemoryEventKind
  let reason: ReasonCode
  switch (a.op) {
    case 'add':
      if (a.store === 'pending') {
        kind = 'decline'
        reason = a.writer.endsWith(':flagged') ? 'gate_blocked_instruction' : 'inferred_pending_confirmation'
      } else {
        kind = 'promote'
        reason = fact?.source === 'user_asserted' ? 'user_stated' : 'inferred_high_conf'
      }
      break
    case 'confirm': kind = 'promote'; reason = 'user_confirmed'; break
    case 'replace':
      kind = 'supersede'
      reason = a.after?.source === 'user_asserted' ? 'user_corrected' : 'superseded_by_newer'
      break
    case 'retire':
      kind = 'retire'
      reason = a.writer.includes('supersede') ? 'superseded_by_newer' : 'user_confirmed'
      break
    case 'remove': kind = a.writer === 'forget' ? 'forget' : 'retire'; reason = 'explicit_forget'; break
    case 'reject':
      kind = a.writer.endsWith(':retract') ? 'contradict' : 'decline'
      reason = a.writer.endsWith(':retract') ? 'conflicts_with_fact' : 'user_rejected'
      break
    case 'archive': kind = 'retire'; reason = 'user_confirmed'; break
    case 'restore':
    case 'undo': kind = 'restore'; reason = 'user_confirmed'; break
  }
  const forgetting = kind === 'forget'
  return {
    session: a.turn,
    turn: a.turn,
    kind,
    factId: keyOfFactId(a.factId),
    ...(a.op === 'replace' && a.after ? { afterFactId: factKey(a.after) } : {}),
    ...(fact?.key ? { attributeKey: fact.key } : {}),
    store: a.store,
    ...(withImages && !forgetting && a.before ? { before: { ...a.before } } : {}),
    ...(withImages && !forgetting && a.after ? { after: { ...a.after } } : {}),
    reason,
    sources: sourcesFor(a, fact, withImages && !forgetting),
    decidedBy,
    ...(fact?.confidence ? { confidence: fact.confidence } : {}),
    ...(a.group ? { group: a.group } : {}),
  }
}

/** Drops quotes and images from every earlier event about a forgotten fact, so the log cannot be used to read it back. */
export function scrubForgotten(log: MemoryEvent[], forgottenKeys: Set<string>): MemoryEvent[] {
  if (forgottenKeys.size === 0) return log
  return log.map((e) => {
    if (!forgottenKeys.has(e.factId) && !(e.afterFactId && forgottenKeys.has(e.afterFactId))) return e
    const { before, after, ...rest } = e
    void before
    void after
    return { ...rest, sources: e.sources.map(({ quote, ...s }) => { void quote; return s }) }
  })
}

/** Keeps the newest `keep` events (the app's contract says how many). */
export function trimEvents(log: MemoryEvent[], keep: number): MemoryEvent[] {
  return log.length > keep ? log.slice(log.length - keep) : log
}

/**
 * Replays an event stream from empty and returns the ids of the durable facts, in order. This is
 * the correctness check for the log: it must equal `factKey()` over the stored durable list.
 * `unsupported` counts events it cannot replay (an undo reinserts at a recorded position).
 */
export function foldDurable(events: MemoryEvent[]): { ids: string[]; unsupported: number } {
  let ids: string[] = []
  let unsupported = 0
  for (const e of events) {
    if (e.store !== 'durable') continue
    if (e.kind === 'promote') ids.push(e.factId)
    else if (e.kind === 'supersede') {
      ids = ids.filter((i) => i !== e.factId)
      if (e.afterFactId) ids.push(e.afterFactId)
    } else if (e.kind === 'retire' || e.kind === 'forget') ids = ids.filter((i) => i !== e.factId)
    else if (e.kind === 'restore') unsupported++
  }
  return { ids, unsupported }
}

export interface EventFilter {
  /** A fact id as printed by `formatMemoryEvents` (`f_xxxxxxxx`), or an attribute key. */
  fact?: string
  kind?: MemoryEventKind
}

export function filterEvents(events: MemoryEvent[], f: EventFilter = {}): MemoryEvent[] {
  return events.filter((e) => (!f.fact || e.factId === f.fact || e.afterFactId === f.fact || e.attributeKey === f.fact) && (!f.kind || e.kind === f.kind))
}

/** `/memory history events [fact]`: one line per event, with the reason and its sources. Shared by the CLI and chat-ui. */
export function formatMemoryEvents(events: MemoryEvent[]): string {
  if (events.length === 0) return 'No memory events recorded (AUDIT_MEMORY_EVENTS is off, or nothing has changed yet).'
  return events
    .map((e) => {
      const text = (e.after ?? e.before)?.text
      const src = e.sources.map((s) => `${s.type}:${s.ref}${s.quote ? ` "${s.quote}"` : ''}`).join(', ')
      return `#${e.seq} ${e.at} ${e.kind} ${e.factId}${text ? ` "${text}"` : ''} — ${e.reason} by ${e.decidedBy}${src ? ` [${src}]` : ''}`
    })
    .join('\n')
}

/** A decision that wrote nothing (a promotion declined, a duplicate, a contradiction found) still leaves an event. */
export function decisionEvent(kind: MemoryEventKind, reason: ReasonCode, fact: EventFactShape, turn: string, extra: Partial<MemoryEventDraft> = {}): MemoryEventDraft {
  return {
    session: turn, turn, kind, factId: factKey(fact), ...(fact.key ? { attributeKey: fact.key } : {}), store: 'session', reason,
    sources: [{ type: 'user_message', ref: fact.sourceTurn }], decidedBy: fact.source === 'user_asserted' ? 'rule' : 'classifier',
    ...(fact.confidence ? { confidence: fact.confidence } : {}), ...extra,
  }
}

/** Numbers and times drafts. `seq` continues the stored log or the last number this writer handed out, whichever is higher, so events that are only sent to sinks (the log being off) keep counting. */
export function stampEvents(drafts: MemoryEventDraft[], stored: readonly MemoryEvent[], lastSeq: number, at: string): { events: MemoryEvent[]; lastSeq: number } {
  let seq = Math.max(stored.length > 0 ? stored[stored.length - 1].seq : 0, lastSeq)
  const events = drafts.map((d) => ({ ...d, seq: ++seq, at }))
  return { events, lastSeq: seq }
}

/** The stored log after adding `events`: earlier events about a fact that a `forget` removed lose their text and quotes, then the log is trimmed to the newest `keep`. */
export function appendToEventLog(log: MemoryEvent[], events: MemoryEvent[], keep: number): MemoryEvent[] {
  const forgotten = new Set(events.filter((e) => e.kind === 'forget').map((e) => e.factId))
  return trimEvents(scrubForgotten([...log, ...events], forgotten), keep)
}
