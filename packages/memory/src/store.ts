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

/** What a search looks in: the same narrowing as a query, applied inside the search, never to its results. */
export type Narrow = Pick<Query, 'userId' | 'agentId' | 'conversationId' | 'kind' | 'tool' | 'outcome' | 'since' | 'until'> & {
  notConversationId?: string
}

export interface Ranked {
  entry: TimelineEntry
  /** Higher is better. Comparable only within one search. */
  score: number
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
  /** Entries sharing a word with the query, best first (BM25). */
  matchWords(narrow: Narrow, words: readonly string[], limit: number): Promise<Ranked[]>
  putVectors(userId: string, model: string, vectors: readonly { id: string; vector: readonly number[] }[]): Promise<void>
  /** Entries by cosine similarity to the vector, among those with a vector of this model. */
  nearest(narrow: Narrow, model: string, vector: readonly number[], limit: number): Promise<Ranked[]>
  /** Entries that have no vector of this model yet. */
  withoutVector(userId: string, model: string, limit: number): Promise<TimelineEntry[]>
  /** Removes for good. With `erase`, the text is also overwritten where the store can. */
  remove(scope: RemoveScope, options?: { erase?: boolean }): Promise<number>
  close(): Promise<void>
}
