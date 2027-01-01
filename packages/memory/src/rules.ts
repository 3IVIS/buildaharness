// Strength and status are computed by rule (blueprint section 3), never taken from a model's confidence.
import type { Memory, MemoryPolicy, SaidBy, Statement, Strength } from './types.js'

const TRUST: Record<SaidBy, number> = { user: 4, tool: 3, agent: 2, document: 1, web: 0 }
export const WAITING_EXPIRY_DAYS = 90

export const leastTrusted = (a: SaidBy, b: SaidBy): SaidBy => (TRUST[a] <= TRUST[b] ? a : b)

const counts = (s: Statement): boolean => s.effect === 'supports' && !s.echo && s.stance !== 'hypothetical' && s.stance !== 'question' && s.stance !== 'quoting'

export function strengthOf(statements: readonly Statement[]): Strength {
  const support = statements.filter(counts)
  if (support.some((s) => s.saidBy === 'user' && s.how === 'said' && s.stance === 'asserted')) return 'established'
  // Separate acts only: a conversation counts once, and only the user's words and observed results raise a claim.
  const independent = new Set(
    support.filter((s) => (s.saidBy === 'user' || s.saidBy === 'tool') && s.confidence === 'direct').map((s) => s.ref.conversationId),
  )
  if (independent.size >= 2) return 'likely'
  return support.some((s) => s.confidence === 'direct') ? 'possible' : 'hunch'
}

export function sensitiveHeld(m: Pick<Memory, 'sensitive'>, asked: boolean, policy: MemoryPolicy): boolean {
  return !!m.sensitive && !asked && (policy.sensitive ?? 'ask') === 'ask'
}

/** Where a new or newly supported claim goes. `held` keeps it waiting whatever its strength. */
export function statusFor(strength: Strength, how: 'said' | 'inferred', held: boolean, policy: MemoryPolicy): 'active' | 'waiting' {
  if (held) return 'waiting'
  if (strength === 'established') return 'active'
  const mode = policy.writeMode ?? 'staged'
  if (mode === 'user_only') return how === 'said' ? 'active' : 'waiting'
  return mode === 'auto' && strength !== 'hunch' ? 'active' : 'waiting'
}

/** Whether a waiting memory may be used outside the conversation it came from. */
export function usableWhileWaiting(m: Memory, policy: MemoryPolicy, now: Date): boolean {
  const touched = Date.parse(m.lastUsedAt ?? m.updatedAt)
  return (
    (policy.useWaiting ?? 'ordinary') === 'ordinary' &&
    m.status === 'waiting' &&
    m.origin === 'user' &&
    m.lifetime === 'lasting' &&
    m.strength !== 'hunch' &&
    !m.sensitive &&
    !m.instructionLike &&
    now.getTime() - touched < WAITING_EXPIRY_DAYS * 86_400_000
  )
}
