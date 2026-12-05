import { z } from 'zod'
import {
  factKey, keyOfFactId, eventFromAudit as partEventFromAudit, scrubForgotten, trimEvents as partTrimEvents, foldDurable, filterEvents, formatMemoryEvents, InMemoryEventSink,
  type MemoryEvent as PartMemoryEvent, type MemoryEventKind as PartKind, type ReasonCode as PartReason, type SourceRef as PartSourceRef, type DecidedBy as PartDecidedBy, type SourceType as PartSourceType,
  type AuditLike as PartAuditLike, type EventSink, type EventFilter, type MemoryEventDraft,
} from '@buildaharness/runtime'
import { MEMORY_EVENT_KINDS, MEMORY_REASON_CODES, MEMORY_SOURCE_TYPES, MEMORY_DECIDED_BY, MEMORY_EVENT_STORE_KEY, MEMORY_EVENT_KEEP } from './_memory-core-generated.js'
import type { UserFact } from './fact-extraction.js'

/**
 * One record per memory transition: what changed, WHY (a closed, countable reason code) and which sources justified it. The
 * building, scrubbing, replay, filtering and formatting are the shared part (`@buildaharness/runtime`, fact-memory-events); what is
 * this app's is the wire vocabulary from the shared contract (`spec/memory-core.json`, so the Python twin sees the same names), the
 * schemas built from it, and the key and size of the stored log.
 */
export const MEMORY_EVENTS_KEY: string = MEMORY_EVENT_STORE_KEY
export const MEMORY_EVENTS_KEEP: number = MEMORY_EVENT_KEEP

export const MemoryEventKindSchema = z.enum(MEMORY_EVENT_KINDS)
export const ReasonCodeSchema = z.enum(MEMORY_REASON_CODES)
export const SourceRefSchema = z.object({
  type: z.enum(MEMORY_SOURCE_TYPES),
  /** messageId | toolCallId | factKey | command name. */
  ref: z.string(),
  /** Short justification the reader sees; present only with images on, and removed when the fact is forgotten. */
  quote: z.string().optional(),
})
export const MemoryEventSchema = z.object({
  seq: z.number().int(),
  at: z.string(),
  session: z.string(),
  turn: z.string(),
  kind: MemoryEventKindSchema,
  /** `factKey()` of the fact the event is about (the pre-image for a supersession). */
  factId: z.string(),
  /** `factKey()` of the replacement, for a supersession. */
  afterFactId: z.string().optional(),
  attributeKey: z.string().optional(),
  store: z.enum(['durable', 'pending', 'rejected', 'session']).optional(),
  before: z.object({ text: z.string() }).passthrough().optional(),
  after: z.object({ text: z.string() }).passthrough().optional(),
  reason: ReasonCodeSchema,
  sources: z.array(SourceRefSchema),
  decidedBy: z.enum(MEMORY_DECIDED_BY),
  confidence: z.enum(['high', 'medium', 'low']).optional(),
  group: z.string().optional(),
})

export type MemoryEventKind = z.infer<typeof MemoryEventKindSchema>
export type ReasonCode = z.infer<typeof ReasonCodeSchema>
export type SourceRef = z.infer<typeof SourceRefSchema>
export type MemoryEvent = z.infer<typeof MemoryEventSchema>
export type { MemoryEventDraft, EventSink, EventFilter }

// The part's closed vocabulary must be the contract's: a word added to spec/memory-core.json and not to the part fails the build here.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never
const vocabularyAgrees: [Same<MemoryEventKind, PartKind>, Same<ReasonCode, PartReason>, Same<SourceRef, PartSourceRef>, Same<z.infer<typeof MemoryEventSchema>['decidedBy'], PartDecidedBy>, Same<(typeof MEMORY_SOURCE_TYPES)[number], PartSourceType>, Same<MemoryEvent, PartMemoryEvent>] = [true, true, true, true, true, true]
void vocabularyAgrees

export { InMemoryEventSink, factKey, keyOfFactId, scrubForgotten, foldDurable, filterEvents, formatMemoryEvents }

/** The slice of an audit entry an event is derived from (structural, so this module never imports the service). */
export type AuditLike = PartAuditLike<UserFact>

export const eventFromAudit: (a: AuditLike, withImages: boolean) => MemoryEventDraft = partEventFromAudit

/** Keeps the newest `keep` events (default: this app's `MEMORY_EVENTS_KEEP`). */
export function trimEvents(log: MemoryEvent[], keep = MEMORY_EVENTS_KEEP): MemoryEvent[] {
  return partTrimEvents(log, keep)
}
