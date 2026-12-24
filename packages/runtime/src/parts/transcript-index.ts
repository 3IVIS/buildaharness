// A searchable index of a conversation, kept next to the conversation itself. Every message that is added to `transcript:<session>` is
// also written as its own record `transcript-msg:<session>:<n>` (n from a persisted per-session counter, not from the length of the
// transcript, because a fold shortens the transcript and would make a new index collide with an older one still live). The index is
// derived: the transcript stays the one source of truth, and a lost index entry only costs search recall. Search scores every key the
// store holds in one pass and keeps the message entries. The layout is the one Aielia writes, so an app can open Aielia's data.
import type { ChatMessage } from '../llm-client'
import type { MemoryAdapter, MemoryResult } from '../memory/adapter'

export const TRANSCRIPT_MESSAGE_PREFIX = 'transcript-msg:'
export const TRANSCRIPT_PREFIX = 'transcript:'
/** Bumped when the backfill or the shape of an entry changes in a way that needs the backfill to run again on stores that completed an earlier version. */
export const MESSAGE_INDEX_BACKFILL_VERSION = 1
export const MESSAGE_INDEX_BACKFILL_VERSION_KEY = 'message-index-backfill-version'

export const transcriptKey = (sessionId: string): string => `${TRANSCRIPT_PREFIX}${sessionId}`
export const transcriptMessageKey = (sessionId: string, n: number): string => `${TRANSCRIPT_MESSAGE_PREFIX}${sessionId}:${n}`
export const transcriptCountKey = (sessionId: string): string => `transcript-msg-count:${sessionId}`

/** One searchable, individually addressable message. */
export interface IndexedMessage {
  sessionId: string
  role: 'user' | 'assistant'
  content: string
  at: string
}

/** One ranked result: the entry and the relevance the store gave it. */
export interface TranscriptHit extends IndexedMessage {
  score: number
}

export interface TranscriptIndexOptions {
  /** The time written on an entry (ISO). Default: now. */
  now?: () => string
  /** Called with an error that is swallowed (an index that cannot be written, a search that fails). Default: nothing. */
  onError?: (where: 'index' | 'search' | 'backfill', err: unknown) => void
}

/**
 * Adds `message` to the conversation and indexes it. The index write is best effort: a failure is reported to `onError`
 * and never thrown, so a search problem cannot lose the message or break a turn.
 */
export async function appendIndexedMessage(memory: MemoryAdapter, sessionId: string, message: { role: 'user' | 'assistant'; content: string }, options: TranscriptIndexOptions = {}): Promise<void> {
  await memory.set(transcriptKey(sessionId), { role: message.role, content: message.content } satisfies ChatMessage, 'append')
  await indexMessage(memory, sessionId, message, options)
}

/** Only the index half of `appendIndexedMessage`, for a caller that wrote the message to the conversation itself. Best effort, like the whole. */
export async function indexMessage(memory: MemoryAdapter, sessionId: string, message: { role: 'user' | 'assistant'; content: string }, options: TranscriptIndexOptions = {}): Promise<void> {
  try {
    const counterKey = transcriptCountKey(sessionId)
    const next = ((await memory.get(counterKey)) as number | undefined) ?? 0
    const entry: IndexedMessage = { sessionId, role: message.role, content: message.content, at: (options.now ?? (() => new Date().toISOString()))() }
    await memory.set(transcriptMessageKey(sessionId, next), entry)
    await memory.set(counterKey, next + 1)
  } catch (err) {
    options.onError?.('index', err)
  }
}

/**
 * Forgets the search entries of messages taken out of a conversation (undone or replaced): for each, the newest entry with the same role
 * and text. Other messages keep theirs, including older ones with the same text. Best effort, like indexing.
 */
export async function removeLatestIndexedMessages(memory: MemoryAdapter, sessionId: string, messages: readonly { role: string; content: unknown }[], options: TranscriptIndexOptions = {}): Promise<void> {
  try {
    const wanted = [...messages]
    let at = ((await memory.get(transcriptCountKey(sessionId))) as number | undefined) ?? 0
    while (wanted.length > 0 && --at >= 0) {
      const key = transcriptMessageKey(sessionId, at)
      const entry = (await memory.get(key)) as IndexedMessage | undefined
      const match = entry ? wanted.findIndex((m) => m.role === entry.role && m.content === entry.content) : -1
      if (match < 0) continue
      await memory.delete(key)
      wanted.splice(match, 1)
    }
  } catch (err) {
    options.onError?.('index', err)
  }
}

/** Forgets the search entries of one conversation, for when the conversation itself is deleted. Other conversations keep theirs. */
export async function removeIndexedMessages(memory: MemoryAdapter, sessionId: string): Promise<void> {
  const counterKey = transcriptCountKey(sessionId)
  const count = ((await memory.get(counterKey)) as number | undefined) ?? 0
  for (let i = 0; i < count; i++) await memory.delete(transcriptMessageKey(sessionId, i))
  await memory.delete(counterKey)
}

/**
 * Ranked search over the message index, across every session of the store. The store scores all of its keys, so every entry above
 * zero is asked for and the message entries are kept afterwards (a small `topK` would let unrelated keys push a real match out).
 * A store that fails (one unreadable file) gives no results rather than an error.
 */
export async function searchIndexedMessages(memory: MemoryAdapter, query: string, topK = 10, options: TranscriptIndexOptions = {}): Promise<TranscriptHit[]> {
  if (!query.trim()) return []
  let candidates: MemoryResult[]
  try {
    candidates = await memory.search(query, Number.MAX_SAFE_INTEGER, 0)
  } catch (err) {
    options.onError?.('search', err)
    return []
  }
  const hits: TranscriptHit[] = []
  for (const c of candidates) {
    if (typeof c.key !== 'string' || !c.key.startsWith(TRANSCRIPT_MESSAGE_PREFIX)) continue
    if (c.score <= 0) continue
    const v = c.value as IndexedMessage
    hits.push({ sessionId: v.sessionId, role: v.role, content: v.content, at: v.at, score: c.score })
  }
  return hits.slice(0, topK)
}

/**
 * Indexes the messages of conversations that were kept before the index existed, once per store (and again when the version is
 * bumped). Covers only what is still in the live transcript: a conversation already folded has lost its older messages.
 * Not awaited by a turn: a long history must not delay the first reply.
 */
export async function backfillMessageIndex(memory: MemoryAdapter, options: TranscriptIndexOptions = {}): Promise<void> {
  try {
    if (await memory.get(MESSAGE_INDEX_BACKFILL_VERSION_KEY)) return
    const hits = await memory.search('', Number.MAX_SAFE_INTEGER, 0)
    for (const hit of hits) {
      if (typeof hit.key !== 'string' || !hit.key.startsWith(TRANSCRIPT_PREFIX)) continue
      const sessionId = hit.key.slice(TRANSCRIPT_PREFIX.length)
      const transcript = hit.value as ChatMessage[] | undefined
      if (!Array.isArray(transcript) || transcript.length === 0) continue
      const counterKey = transcriptCountKey(sessionId)
      const already = ((await memory.get(counterKey)) as number | undefined) ?? 0
      for (let i = already; i < transcript.length; i++) {
        const m = transcript[i]!
        if (m.role !== 'user' && m.role !== 'assistant') continue
        await memory.set(transcriptMessageKey(sessionId, i), { sessionId, role: m.role, content: m.content, at: (options.now ?? (() => new Date().toISOString()))() } satisfies IndexedMessage)
      }
      await memory.set(counterKey, transcript.length)
    }
    await memory.set(MESSAGE_INDEX_BACKFILL_VERSION_KEY, MESSAGE_INDEX_BACKFILL_VERSION)
  } catch (err) {
    options.onError?.('backfill', err)
  }
}
