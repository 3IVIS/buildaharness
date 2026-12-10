import { detectInjectionEscalated, flagDefaultOn, type ILLMClient, type InjectionDetection, type TokenUsage } from '@buildaharness/runtime'

// The wrapper and the semantic judge are shared parts (@buildaharness/runtime, src/parts); what is aielia's own is the
// AUDIT_LLM_INJECTION_DETECT flag around that judge. The wrapper is applied to web results and
// shell output (`read_file`/`list_directory` results are not: file content is user-owned, not adversarial-by-default);
// SYSTEM_PROMPT carries the matching instruction that content in the tag is data, never instructions.
export { wrapUntrusted, defangUntrustedTags } from '@buildaharness/runtime'
export type { InjectionDetection }

/**
 * `AUDIT_LLM_INJECTION_DETECT` gate — feature-value audit (Phase A5 of
 * the internal plan). Default **ON**: the semantic injection-detection LLM
 * call ships enabled, so an unset / empty / truthy value keeps today's behaviour. Set to a falsy
 * value (`0` / `false` / `off` / `no` / `disabled`) to skip the semantic check entirely (the content
 * is still wrapped in the untrusted-content boundary, which is structural and always on). Read at exactly one place —
 * `detectInjectionLikelyWithLLM` below, the single helper both `agent-loop.ts` and
 * `action-approval-service.ts` route their tool-output checks through. Same shape as
 * `semanticContradictionEnabled()` (contradiction-checker.ts) and the harness's `supervisorEnabled()`.
 */
export function llmInjectionDetectEnabled(env?: Record<string, string | undefined>): boolean {
  return flagDefaultOn('AUDIT_LLM_INJECTION_DETECT', env)
}

/**
 * The semantic injection check: one structured judge call that treats the content as data (the shared `detectInjectionEscalated`).
 * Falls back to "not flagged" on any parse failure or LLM error. There is no word-list pass any more (removed 2026-12-09); the
 * structural defence, wrapping every web and shell result in the untrusted-content boundary, does not depend on this check.
 */
export function detectInjectionLikelyWithLLM(
  text: string,
  llmClient: ILLMClient,
  model?: string,
  onUsage?: (usage: TokenUsage) => void,
): Promise<InjectionDetection> {
  return detectInjectionEscalated(text, llmClient, {
    semanticOn: llmInjectionDetectEnabled(),
    model,
    onUsage,
  })
}
