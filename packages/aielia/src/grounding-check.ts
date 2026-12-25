// The reply-vs-tool-results check is the runtime's `reply_grounding` part (the prompt, the schema and what an unreadable answer means).
// What is Aielia's: its source shape (a source's `path` is the part's `target`) and the setting that turns the check on.
import { checkReplyGrounding as checkSourceGrounding, type GroundingResult, type ILLMClient, type TokenUsage } from '@buildaharness/runtime'
import type { AssistantSource } from './assistant-source.js'

export type { GroundingResult, GroundingVerdict } from '@buildaharness/runtime'

/**
 * `AUDIT_SEMANTIC_GROUNDING` gate. Default **ON**: an unset / empty / truthy value runs the grounding
 * check, so `answerClaim.verification_status` can only say `verified` for a reply that was compared
 * against the raw tool results. A falsy value (`0` / `false` / `off` / `no` / `disabled`) skips the
 * LLM call and restores the previous, mechanical-only derivation of `verified`. Same shape as
 * `semanticFailureMatchEnabled()`; read at exactly one site, assistant.ts's ResponseService wiring.
 */
export function semanticGroundingEnabled(env?: Record<string, string | undefined>): boolean {
  const source = env ?? (typeof process !== 'undefined' ? process.env : {})
  const raw = String(source.AUDIT_SEMANTIC_GROUNDING ?? '').trim().toLowerCase()
  if (raw === '') return true
  return !['0', 'false', 'off', 'no', 'disabled'].includes(raw)
}

/** See the part's `checkReplyGrounding`: one bounded model call; `not_checked` when there is nothing to compare or on any error. */
export function checkReplyGrounding(
  input: { question: string; reply: string; sources: readonly AssistantSource[] | undefined },
  llmClient: ILLMClient,
  model?: string,
  onUsage?: (usage: TokenUsage) => void,
): Promise<GroundingResult> {
  const sources = input.sources?.map((s) => ({ tool: s.tool, target: s.path, excerpt: s.excerpt }))
  return checkSourceGrounding({ question: input.question, reply: input.reply, sources }, llmClient, model, onUsage)
}
