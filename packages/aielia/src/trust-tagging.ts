import { detectInjectionEscalated, type ILLMClient, type InjectionDetection, type TokenUsage } from '@buildaharness/runtime'
import { containsCJK } from '@buildaharness/harness'
import { getInjectionPatterns } from './lexical/patterns.js'
import { lexicalActive } from './lexical/lexical-mode.js'

// The wrapper and the semantic judge are shared parts (@buildaharness/runtime, src/parts); what is aielia's own is the word
// pre-pass, the AUDIT_LLM_INJECTION_DETECT flag and the length gate around that judge. The wrapper is applied to web results and
// shell output (`read_file`/`list_directory` results are not: file content is user-owned, not adversarial-by-default);
// SYSTEM_PROMPT carries the matching instruction that content in the tag is data, never instructions.
export { wrapUntrusted, defangUntrustedTags } from '@buildaharness/runtime'
export type { InjectionDetection }

// A speed bump, not real defense — regex-based, will miss paraphrased attempts
// and can false-positive on benign text that happens to use these phrases. Patterns now live in
// packages/aielia/src/lexical/patterns/injection-patterns.json (see
// lexical/patterns.ts) — mirrored in this package's file-tools-mcp-server.mjs, which reads the
// same JSON directly since it's a standalone script that can't import this module.
const INJECTION_PATTERNS = getInjectionPatterns()

/** Content is always still returned to the model, flagged or not — this only decides whether a warning gets prepended. */
export function detectInjectionLikely(text: string): InjectionDetection {
  // lexicalMode: with the injection family off the regex pass never flags (the LLM escalation, when
  // enabled, is then the only check). See lexical/lexical-mode.ts.
  if (!lexicalActive('injection')) return { flagged: false }
  for (const { pattern, reason } of INJECTION_PATTERNS) {
    if (pattern.test(text)) return { flagged: true, reason }
  }
  return { flagged: false }
}

// Below this length there's essentially no room to embed a convincing fake instruction —
// skips the LLM call for short, ordinary tool output ("5 files found", "200 OK", a one-line
// answer) where the regex check above is already sufficient.
const MIN_LENGTH_FOR_LLM_CHECK = 200

// A flat `.length` (UTF-16 code units) count under-weights CJK text: Chinese has no inter-word
// whitespace and each character carries roughly a full syllable/morpheme of meaning, so a fixed
// character count holds substantially more content than the same count of English (which includes
// plenty of spaces and averages ~5 characters per word). Weighting each CJK character at 3x
// brings a Chinese string's "effective length" back in line with an equivalent-content English
// string, so the same MIN_LENGTH_FOR_LLM_CHECK threshold triggers at a comparable amount of real
// content for both, rather than requiring roughly 3x more actual Chinese text before the LLM
// escalation ever fires. The 3x weight is a first-pass estimate (not derived from a corpus
// analysis) — worth a native/fluent-speaker sanity check alongside the rest of this plan's
// Chinese content, per the internal plan's Phase 2b step 2.
function effectiveLengthForLLMCheck(text: string): number {
  let weighted = 0
  for (const ch of text) {
    weighted += containsCJK(ch) ? 3 : 1
  }
  return weighted
}

/**
 * `AUDIT_LLM_INJECTION_DETECT` gate — feature-value audit (Phase A5 of
 * the internal plan). Default **ON**: the semantic injection-detection LLM
 * call ships enabled, so an unset / empty / truthy value keeps today's behaviour. Set to a falsy
 * value (`0` / `false` / `off` / `no` / `disabled`) to skip the LLM escalation entirely and fall
 * back to the always-on deterministic regex/pattern pass only. Read at exactly one place —
 * `detectInjectionLikelyWithLLM` below, the single helper both `agent-loop.ts` and
 * `action-approval-service.ts` route their tool-output checks through. Same shape as
 * `semanticContradictionEnabled()` (contradiction-checker.ts) and the harness's `supervisorEnabled()`.
 */
export function llmInjectionDetectEnabled(env?: Record<string, string | undefined>): boolean {
  const source = env ?? (typeof process !== 'undefined' ? process.env : {})
  const raw = String(source.AUDIT_LLM_INJECTION_DETECT ?? '').trim().toLowerCase()
  if (raw === '') return true
  return !['0', 'false', 'off', 'no', 'disabled'].includes(raw)
}

/**
 * Semantic escalation layered on top of the regex check above — only reached when the regex found nothing (a real
 * injection attempt this codebase has already seen looks nothing like the fixed phrase list) and the content is long enough
 * to plausibly hide one. Falls back to "not flagged" on any parse failure or LLM error — a missed detection costs nothing
 * worse than the regex-only behavior this is layered on top of. The pipeline (first pass, switch, length gate, one structured
 * judge call that treats the content as data) is the shared `detectInjectionEscalated`; the word pass, the flag and the CJK
 * weighting are this app's. `AUDIT_LLM_INJECTION_DETECT` OFF → pattern pass only, no LLM call. The length gate is a
 * lexical-era shortcut ("the regex is enough for short output"): with the injection family off there is no regex to lean on,
 * so the LLM sees every output.
 */
export function detectInjectionLikelyWithLLM(
  text: string,
  llmClient: ILLMClient,
  model?: string,
  onUsage?: (usage: TokenUsage) => void,
): Promise<InjectionDetection> {
  return detectInjectionEscalated(text, llmClient, {
    prePass: detectInjectionLikely,
    semanticOn: llmInjectionDetectEnabled(),
    minLengthForJudge: lexicalActive('injection') ? MIN_LENGTH_FOR_LLM_CHECK : undefined,
    weigh: effectiveLengthForLLMCheck,
    model,
    onUsage,
  })
}
