// The `trusted_by_conversation` kind of approval: the person said yes in the conversation, and the action is then approved by
// its id. It runs on the shared approve unchanged: the preview has no state to compare (`basis` is a fixed marker), so the
// fingerprint is a hash of {kind, payload, basis} over the stored payload, and a record whose payload was edited on disk
// gets a different fingerprint than the one the person was given. See plans/approvals_migration_plan.md, R3.
import type { ActionKind, ApplyContext, Shown } from './approval'
import { canonicalJson, sha256Hex } from './canonical'

export const TRUSTED_BY_CONVERSATION = 'trusted_by_conversation'

/** What a trusted record's preview always holds as `basis`. */
export const TRUSTED_BASIS = { trust: TRUSTED_BY_CONVERSATION } as const

/** The fixed preview of a trusted record. The action itself is described by the record's `kind` and payload. */
export const TRUSTED_SHOWN: Shown = { summary: 'Approved by id after a yes in the conversation', reversible: false }

/**
 * An action kind approved by id after a yes in the conversation. `parse` must return the same payload for what it has already
 * returned (it is applied to the stored record every time). `apply` does the work; it is given the payload only.
 */
export function trustedByConversationKind<P, R>(def: {
  parse(raw: unknown): P
  apply(payload: P, ctx: ApplyContext): Promise<R>
  lockKey?(payload: P): string
  maybeAppliedWarning?: string
}): ActionKind<P, R> {
  return {
    trusted: true,
    parse: def.parse,
    async preview() { return { basis: { ...TRUSTED_BASIS }, shown: { ...TRUSTED_SHOWN } } },
    apply: def.apply,
    ...(def.lockKey ? { lockKey: def.lockKey } : {}),
    ...(def.maybeAppliedWarning ? { maybeAppliedWarning: def.maybeAppliedWarning } : {}),
  }
}

/**
 * The shared fields of a record staged under `trusted_by_conversation`: what a format v2 file stores beside Chat's own keys.
 * `payload` must be what the kind's `parse` returns (JSON round-tripped), so the shared approve recomputes the same fingerprint.
 */
export async function trustedStamp(kind: string, payload: unknown, opts: { origin?: 'user' | 'untrusted'; unknownOutcomes?: number } = {}): Promise<{ basis: unknown; shown: Shown; fingerprint: string }> {
  const stored = JSON.parse(JSON.stringify(payload ?? null)) as unknown
  const attempts = opts.unknownOutcomes ?? 0
  const fingerprint = await sha256Hex(canonicalJson({
    kind, payload: stored, basis: { ...TRUSTED_BASIS },
    ...(opts.origin ? { origin: opts.origin } : {}),
    ...(attempts > 0 ? { attempts } : {}),
  }))
  return { basis: { ...TRUSTED_BASIS }, shown: { ...TRUSTED_SHOWN }, fingerprint }
}

/**
 * Marks an existing kind as approved by id after a yes in the conversation: a record of it decoded from Chat's version 1 (no stored
 * fingerprint) is approved with the fingerprint computed over its stored payload at approve time. Preview and apply are the kind's own.
 */
export function trustedByConversation<P, R>(kind: ActionKind<P, R>): ActionKind<P, R> {
  return { ...kind, trusted: true }
}
