// The storage port (blueprint section 6). One row per record; nothing loads everything a user has.
import type { Action, Outcome, RecordMessage, TimelineEntry } from './types.js'

export type NewEntry = Omit<RecordMessage, 'seq'> | Omit<Action, 'seq'>

export interface Position {
  at: string
  conversationId: string
  seq: number
}

export interface Query {
  /** Always required: one user's records can never be read through another's query. */
  userId: string
  agentId?: string
  conversationId?: string
  kind?: TimelineEntry['kind']
  tool?: string
  outcome?: Outcome
  since?: string
  until?: string
  /** Only entries after this one, in the order below. */
  after?: Position
  limit: number
}

export interface RemoveScope {
  userId: string
  agentId?: string
  conversationId?: string
}

export interface RecordStore {
  /**
   * Stores entries in order, numbering them after the last one of their conversation, all or nothing. An entry whose id this
   * user already has is skipped. Returns what was stored.
   */
  append(entries: readonly NewEntry[]): Promise<TimelineEntry[]>
  /** Stores entries that already have numbers (an import). An id this user already has, or a taken number, is skipped. */
  restore(entries: readonly TimelineEntry[]): Promise<number>
  get(userId: string, id: string): Promise<TimelineEntry | undefined>
  /** Ordered by time, then conversation, then number; with `conversationId`, by number. */
  query(query: Query): Promise<TimelineEntry[]>
  /** Removes for good. With `erase`, the text is also overwritten where the store can. */
  remove(scope: RemoveScope, options?: { erase?: boolean }): Promise<number>
  close(): Promise<void>
}
