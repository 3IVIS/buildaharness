import type { ILLMClient, TokenUsage } from '@buildaharness/runtime'
import type { FailureModeEntry } from '@buildaharness/harness'
import { defineJudge } from '@buildaharness/runtime'

const MATCH_SCHEMA = {
  type: 'object',
  properties: {
    matched: { type: 'boolean' },
    matched_pattern: { type: 'string' },
    confidence: { type: 'number' },
  },
  required: ['matched'],
}

/**
 * `AUDIT_SEMANTIC_FAILURE_MATCH` gate — feature-value audit (Phase A6 of
 * the internal plan). Default **ON**: the semantic failure-mode-matcher
 * LLM call ships enabled, so an unset / empty / truthy value keeps today's behaviour. Set to a
 * falsy value (`0` / `false` / `off` / `no` / `disabled`) to skip the LLM call entirely and fall
 * back to `FailureModeLibrary.match()`'s exact-string-overlap check only. Read at exactly one call
 * site — `harness-bridge.ts`, where the `semanticFailureMatcher` host hook is wired. Same shape as
 * `semanticContradictionEnabled()` (contradiction-checker.ts) / `llmInjectionDetectEnabled()`
 * (trust-tagging.ts) and the harness's `supervisorEnabled()`.
 */
export function semanticFailureMatchEnabled(env?: Record<string, string | undefined>): boolean {
  const source = env ?? (typeof process !== 'undefined' ? process.env : {})
  const raw = String(source.AUDIT_SEMANTIC_FAILURE_MATCH ?? '').trim().toLowerCase()
  if (raw === '') return true
  return !['0', 'false', 'off', 'no', 'disabled'].includes(raw)
}

const SYSTEM_PROMPT =
  'You match a set of observed symptoms against a curated library of known failure patterns — ' +
  'not by exact wording, but by meaning (e.g. "the request took too long and timed out" matches ' +
  'a curated symptom of "request timed out"). You are given "symptoms" (free-text observations) ' +
  'and "libraryEntries" (each with an id, failure_class, curated symptoms, and a description) as ' +
  'JSON. If one entry\'s pattern genuinely matches, respond with JSON only: {"matched": true, ' +
  '"matched_pattern": entry id, "confidence": number between 0 and 1}. ' +
  'If none genuinely match, respond {"matched": false}. Do not force a match onto an unrelated pattern.'

type FailureMatch = { failure_class: string; confidence: number; matched_pattern: string }

const failureMatchJudge = defineJudge<{ symptoms: string[]; libraryEntries: readonly FailureModeEntry[] }, FailureMatch | null>({
  marker: 'You match a set of observed symptoms against a curated library',
  system: SYSTEM_PROMPT,
  schema: MATCH_SCHEMA,
  input: (input) => input,
  read: (parsed, { libraryEntries }) => {
    const { matched, matched_pattern, confidence } = parsed as {
      matched?: unknown
      matched_pattern?: unknown
      confidence?: unknown
    }
    if (matched !== true) return null
    const entry = libraryEntries.find((e) => e.id === matched_pattern)
    if (!entry) return null
    const bounded = typeof confidence === 'number' ? Math.min(1, Math.max(0, confidence)) : 0.5
    return { failure_class: entry.failure_class, matched_pattern: entry.id, confidence: bounded }
  },
  unusable: { failOpen: () => null },
})

/**
 * One LLM call checking a symptom set against the whole failure-mode library at once (never
 * one call per entry) — layered on top of FailureModeLibrary.match()'s own exact-string-overlap
 * check, which requires a symptom to be byte-for-byte identical to a curated one. That exact-match
 * floor (and the shared-subject gates in detect-contradictions.ts / review-proposed-change.ts —
 * see looksLikeCodingFact's doc comment in contradiction-checker.ts) is why decomposition-classifier.ts
 * and plan-builder.ts prompt task descriptions to lead with their concrete subject: consistent
 * subject vocabulary gives every lexical layer, not just this one, real overlap to match on. Since
 * observations are free text ("Task executed: ...", "Result: ..."), exact equality against a
 * curated list almost never happens by chance — this is what actually lets the library
 * recognize a known failure pattern described in different words. The model only picks an entry: an id the library does not
 * hold is no match, and the failure class is the entry's, never the model's. Falls back to "no match" on
 * any parse failure or LLM error, matching this codebase's other LLM-backed classifiers — a
 * missed match costs nothing worse than the exact-match-only behavior this is layered on top of.
 */
export async function checkSemanticFailureMatch(
  symptoms: string[],
  libraryEntries: readonly FailureModeEntry[],
  llmClient: ILLMClient,
  model?: string,
  onUsage?: (usage: TokenUsage) => void,
): Promise<{ failure_class: string; confidence: number; matched_pattern: string } | null> {
  if (symptoms.length === 0 || libraryEntries.length === 0) return null

  return failureMatchJudge({ symptoms, libraryEntries }, { client: llmClient, model, onUsage })
}
