import type { ChatMessage, ILLMClient, MemoryAdapter, TokenUsage } from '@buildaharness/runtime'
import {
  DigestStore as CoreDigestStore, conversationDigestId as coreConversationDigestId, endConversation as coreEndConversation, callDigest as coreCallDigest, writeDigest as coreWriteDigest,
  EPISODIC_KEY_PREFIX, EPISODIC_INDEX_KEY, DEFAULT_RETENTION_DAYS, DIGEST_SYSTEM_MARKER,
  type SessionDigest, type DigestCallResult as CoreDigestCallResult, type DigestCallDeps, type Screen,
} from '@buildaharness/runtime'
import { shortenForCheck } from './task-completion-check.js'
import type { UserFact } from './fact-extraction.js'
import type { FactCategory } from './turn-intent-classifier.js'

/**
 * Episodic tier (M3 of the agent memory framework plan): one rolling handoff digest per conversation, kept apart from
 * durable facts. Never injected into the prompt; read by the recall tool. The store, the digest call and the key layout are
 * the shared part (`packages/runtime/src/parts/fact-memory-digest.ts`, layer 2 of `parts.fact_memory`); this file keeps
 * what is the app's: the flags read from the environment, the fact categories, shortening of long messages, and the
 * `UserFact` type of the facts a flush returns.
 *
 * STORAGE CONTRACT (the recall tool codes against this): a digest lives at `episodic:<digestId>` as a `SessionDigest`;
 * `digestId` is `<sessionId>:<conversationId>`; every live digest id is listed in `episodic-index`.
 */
export type { SessionDigest }
export { EPISODIC_KEY_PREFIX, EPISODIC_INDEX_KEY, DEFAULT_RETENTION_DAYS, DIGEST_SYSTEM_MARKER }

/** `AUDIT_EPISODIC_DIGEST`: the digest writer and the pre-compaction flush. Default ON since H1 (2026-11-20); `0/false/off/no/disabled` disables. Read where the writer is invoked (assistant.ts). */
export function episodicDigestEnabled(env?: Record<string, string | undefined>): boolean {
  const source = env ?? (typeof process !== 'undefined' ? process.env : {})
  const raw = String(source.AUDIT_EPISODIC_DIGEST ?? '').trim().toLowerCase()
  if (raw === '') return true
  return !['0', 'false', 'off', 'no', 'disabled'].includes(raw)
}

export function episodicRetentionDays(env?: Record<string, string | undefined>): number {
  const source = env ?? (typeof process !== 'undefined' ? process.env : {})
  const n = Number(source.AUDIT_EPISODIC_RETENTION_DAYS)
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_RETENTION_DAYS
}

/** The shared store with the app's retention flag (`AUDIT_EPISODIC_RETENTION_DAYS`), read on every call. */
export class DigestStore extends CoreDigestStore {
  constructor(memory: MemoryAdapter) {
    super(memory, { retentionDays: () => episodicRetentionDays() })
  }
}

export function listDigests(memory: MemoryAdapter, limit?: number): Promise<SessionDigest[]> {
  return new DigestStore(memory).listDigests(limit)
}
export function getDigest(memory: MemoryAdapter, id: string): Promise<SessionDigest | undefined> {
  return new DigestStore(memory).getDigest(id)
}

/** The id of `sessionId`'s current conversation, minted on first need and cleared by `endConversation` (after the final digest). */
export function conversationDigestId(memory: MemoryAdapter, sessionId: string): Promise<string> {
  return coreConversationDigestId(memory, sessionId)
}

export function endConversation(memory: MemoryAdapter, sessionId: string): Promise<void> {
  return coreEndConversation(memory, sessionId)
}

/** The app's side of the digest call: its category names and its shortening of a long message. */
const DIGEST_DEPS: DigestCallDeps = {
  shorten: shortenForCheck,
  categories: ['identity', 'health', 'preference', 'location', 'occupation', 'relationships', 'project', 'other'] satisfies FactCategory[],
}

export interface DigestCallResult extends Omit<CoreDigestCallResult, 'facts'> {
  facts: UserFact[]
}

/**
 * One bounded call; null on any error, unparseable output, empty digest, or a missing secret/instruction judgement (this
 * write fails closed). See `callDigest` in the shared part.
 */
export async function callDigest(
  llm: ILLMClient,
  input: { messages: ChatMessage[]; prior?: SessionDigest; extractFacts: boolean; digestId: string; sessionId: string },
  model?: string,
  onUsage?: (usage: TokenUsage) => void,
): Promise<DigestCallResult | null> {
  return (await coreCallDigest(llm, input, model, onUsage, DIGEST_DEPS)) as DigestCallResult | null
}

/** Writes/refreshes the conversation's digest, folding in the existing one. Fails open for the caller. Never touches DURABLE_FACTS_KEY. */
export async function writeDigest(
  memory: MemoryAdapter,
  llm: ILLMClient,
  args: { sessionId: string; messages: ChatMessage[]; extractFacts: boolean },
  model?: string,
  onUsage?: (usage: TokenUsage) => void,
  screen?: Screen,
): Promise<{ digest: SessionDigest; facts: UserFact[] } | null> {
  return (await coreWriteDigest(memory, llm, args, model, onUsage, { ...DIGEST_DEPS, screen, store: { retentionDays: () => episodicRetentionDays() } })) as { digest: SessionDigest; facts: UserFact[] } | null
}
