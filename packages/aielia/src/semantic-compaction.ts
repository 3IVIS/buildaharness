import type { ChatMessage, ILLMClient, TokenUsage } from '@buildaharness/runtime'
import { summarizeOlderMessages as partSummarize } from '@buildaharness/runtime'

/**
 * `AUDIT_SEMANTIC_COMPACTION` gate. Default **ON** (H1, 2026-11-20; matched pairs 0/3→3/3 and 0/4→4/4): once a transcript is long, transcript-compaction.ts keeps the
 * first 200 characters of each older message and nothing else, so a detail deep in an earlier message (a pasted
 * document, a long answer) is gone from what the model sees — and the model has no tool to search the message index.
 * On, ONE bounded call writes the summary instead (see summarizeOlderMessages); any failure falls back to the
 * truncated form. Costs one call each time the thresholds trip. A falsy value (`0` / `false` / `off` / `no` /
 * `disabled`) disables it. Read at exactly one site: assistant.ts.
 */
export function semanticCompactionEnabled(env?: Record<string, string | undefined>): boolean {
  const source = env ?? (typeof process !== 'undefined' ? process.env : {})
  const raw = String(source.AUDIT_SEMANTIC_COMPACTION ?? '').trim().toLowerCase()
  // Default ON since H1 (2026-11-20); `0` / `false` / `off` / `no` / `disabled` turn it off.
  if (raw === '') return true
  return !['0', 'false', 'off', 'no', 'disabled'].includes(raw)
}

/**
 * One bounded LLM call: the older messages of a long conversation, condensed with their specifics kept. Returns null
 * — the caller then uses the truncated form — on any error, an empty or unparseable answer, or input too large. The call
 * (prompt, schema, caps) is the shared part's `summarizeOlderMessages`; a long message is kept at its start and end.
 */
export async function summarizeOlderMessages(
  older: ChatMessage[],
  llmClient: ILLMClient,
  model?: string,
  onUsage?: (usage: TokenUsage) => void,
): Promise<string | null> {
  return partSummarize(older, llmClient, { model, onUsage })
}
