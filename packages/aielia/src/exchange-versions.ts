// The earlier versions of the latest exchange: changing a message or asking for another reply keeps the one it replaces, and either can be
// the one the conversation goes on from. Only the latest exchange can be switched (what follows an older one depends on it). Kept in the
// memory store beside the transcript; pure (no node:* and no DOM imports).
import type { ChatMessage, MemoryAdapter } from '@buildaharness/runtime'

export const MAX_EXCHANGE_VERSIONS = 5
export const exchangeVersionsKey = (sessionId: string): string => `exchange-versions:${sessionId}`

/** `items[active]` is null while the reply that replaces the others is still being made: the transcript is then the only copy of it. */
export interface ExchangeVersions {
  at: number
  items: (ChatMessage[] | null)[]
  active: number
}

/** Where the latest exchange begins: the last reply (if any) and the run of your messages before it. -1 for an empty conversation. */
export function exchangeStart(transcript: readonly ChatMessage[]): number {
  if (transcript.length === 0) return -1
  let keep = transcript.length
  const endsWithReply = transcript[keep - 1]!.role === 'assistant'
  if (endsWithReply) keep -= 1
  const afterReply = keep
  while (keep > 0 && transcript[keep - 1]!.role === 'user') keep -= 1
  return endsWithReply && keep === afterReply ? Math.max(0, keep - 1) : keep
}

/** The record, only while it still speaks of the latest exchange of this transcript. */
async function current(memory: MemoryAdapter, sessionId: string, transcript: readonly ChatMessage[]): Promise<ExchangeVersions | undefined> {
  const kept = (await memory.get(exchangeVersionsKey(sessionId))) as ExchangeVersions | undefined
  if (!kept || exchangeStart(transcript) !== kept.at || transcript[kept.at]?.role !== 'user') return undefined
  const shown = kept.items[kept.active]
  const tail = transcript.slice(kept.at)
  if (shown) return JSON.stringify(shown) === JSON.stringify(tail) ? kept : undefined
  return tail.at(-1)?.role === 'assistant' ? kept : undefined
}

/** Which version of the latest exchange is shown, and of how many. Undefined when there is only the one. */
export async function exchangeVersionPosition(memory: MemoryAdapter, sessionId: string, transcript: readonly ChatMessage[]): Promise<{ index: number; count: number } | undefined> {
  const kept = await current(memory, sessionId, transcript)
  return kept && kept.items.length > 1 ? { index: kept.active, count: kept.items.length } : undefined
}

/** Called with the transcript as it was BEFORE the latest exchange is taken back: returns what to store once it has been. */
export async function versionsAfterReplacing(memory: MemoryAdapter, sessionId: string, transcript: readonly ChatMessage[]): Promise<ExchangeVersions | undefined> {
  const at = exchangeStart(transcript)
  if (at < 0) return undefined
  const kept = await current(memory, sessionId, transcript)
  const items = kept ? [...kept.items] : [null]
  items[kept ? kept.active : 0] = transcript.slice(at)
  const older = items.filter((v): v is ChatMessage[] => v !== null).slice(-(MAX_EXCHANGE_VERSIONS - 1))
  return { at, items: [...older, null], active: older.length }
}

/** The transcript with version `index` as its latest exchange, and the record to store with it. Undefined when there is no such version. */
export async function switchExchangeVersion(memory: MemoryAdapter, sessionId: string, transcript: readonly ChatMessage[], index: number): Promise<{ transcript: ChatMessage[]; versions: ExchangeVersions } | undefined> {
  const kept = await current(memory, sessionId, transcript)
  if (!kept) return undefined
  const items = [...kept.items]
  items[kept.active] = transcript.slice(kept.at)
  const chosen = items[index]
  if (!chosen) return undefined
  return { transcript: [...transcript.slice(0, kept.at), ...chosen], versions: { at: kept.at, items, active: index } }
}
