/**
 * Checking a claim against the passages stored for it: one bounded question to a model, a verdict, and the record of what the verdict ran on
 * (the claim text and each passage's fingerprint) so a later reader can refuse to show a verdict that no longer applies. A check that could not
 * run is never a pass. The model, the prompt and the call type are the app's: `ask` takes the question's input and returns the parsed answer.
 */
import { wrapUntrusted } from './untrusted'
import type { LineRange } from './source-passages'

export type SupportVerdict = 'supported' | 'partly_supported' | 'not_supported' | 'contradicted'
export const SUPPORT_VERDICTS: readonly SupportVerdict[] = ['supported', 'partly_supported', 'not_supported', 'contradicted']

export interface CheckSource {
  id: string
  kind: string
  address?: string
  lines?: LineRange
  passage?: string
  fingerprint?: string
}

export type ClaimCheckResult =
  | { status: 'no_sources' }
  | { status: 'not_checked'; reason: string }
  | { status: 'checked'; verdict: SupportVerdict; reason: string; fingerprints: Record<string, string> }

/** What the model is shown: the claim, the paragraph around it, and each source with its passage wrapped as untrusted. */
export function claimCheckInput(claim: string, context: string, sources: readonly CheckSource[]): { claim: string; context: string; sources: object[] } {
  return { claim, context, sources: sources.map((s) => ({ id: s.id, kind: s.kind, address: s.address, lines: s.lines, passage: wrapUntrusted(s.passage as string) })) }
}

/**
 * Checks a claim. Sources without text are ignored; none left is `no_sources`. A model that fails or gives no usable verdict is `not_checked`.
 * A claim that rests only on sources of the `ownKinds` (the person's own say-so) is never `supported`: it reads `partly_supported` with the reason said.
 */
export async function checkSupport(
  input: { claim: string; context: string; sources: readonly CheckSource[] },
  ask: (question: { claim: string; context: string; sources: object[] }) => Promise<unknown>,
  options: { ownKinds?: readonly string[] } = {},
): Promise<ClaimCheckResult> {
  const sources = input.sources.filter((s) => s.passage !== undefined && s.passage.trim() !== '')
  if (sources.length === 0) return { status: 'no_sources' }
  let parsed: { verdict?: unknown; reason?: unknown }
  try {
    parsed = (await ask(claimCheckInput(input.claim, input.context, sources))) as { verdict?: unknown; reason?: unknown }
  } catch {
    return { status: 'not_checked', reason: 'The check could not run.' }
  }
  if (!SUPPORT_VERDICTS.includes(parsed?.verdict as SupportVerdict)) return { status: 'not_checked', reason: 'The check returned no usable verdict.' }
  let verdict = parsed.verdict as SupportVerdict
  let reason = typeof parsed.reason === 'string' && parsed.reason.trim() ? parsed.reason.trim() : 'No reason given.'
  const own = options.ownKinds ?? ['say_so']
  if (verdict === 'supported' && sources.every((s) => own.includes(s.kind))) {
    verdict = 'partly_supported'
    reason = `Only the writer's say-so backs this. ${reason}`
  }
  const fingerprints: Record<string, string> = {}
  for (const s of sources) if (s.fingerprint) fingerprints[s.id] = s.fingerprint
  return { status: 'checked', verdict, reason, fingerprints }
}

/**
 * Whether a stored check still applies: it ran on the claim's current text, and every passage it ran on is still the one stored and is not
 * changed or unreachable. 'current', 'not_checked' (no record, or the claim text changed) or 'stale' (a source changed or went).
 */
export function checkCurrency(
  claim: { quote: string },
  check: { claimText: string; sourceFingerprints: Record<string, string> } | undefined,
  sources: readonly { id: string; fingerprint?: string; freshness?: string }[],
): 'current' | 'not_checked' | 'stale' {
  if (!check || check.claimText !== claim.quote) return 'not_checked'
  for (const [id, fingerprint] of Object.entries(check.sourceFingerprints)) {
    const src = sources.find((s) => s.id === id)
    if (!src || src.fingerprint !== fingerprint) return 'stale'
    if (src.freshness === 'changed' || src.freshness === 'unreachable') return 'stale'
  }
  return 'current'
}
