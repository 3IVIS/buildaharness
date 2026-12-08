// The constants of the memory contract, read from spec/memory-core.json (the one file the Python twin and Aielia also read), so a key name or
// an enum value is never typed twice. The Python router validates against the same lists.
import core from '../../../spec/memory-core.json'

const c = core as unknown as {
  enums: { fact_source: string[]; fact_origin: string[]; fact_confidence: string[]; fact_category: string[]; writer: string[]; write_mode_default: string }
  store_keys: Record<string, { key: string }>
  budget: { default_chars: number; priority: Record<string, number> }
  audit: { keep: number }
}

export const FACT_SOURCES: readonly string[] = c.enums.fact_source
export const FACT_ORIGINS: readonly string[] = c.enums.fact_origin
export const FACT_CONFIDENCES: readonly string[] = c.enums.fact_confidence
export const FACT_CATEGORIES: readonly string[] = c.enums.fact_category
export const WRITERS: readonly string[] = c.enums.writer
export const IN_TURN = 'in_turn'

export const STORE_KEYS = {
  durable: c.store_keys.durable.key,
  pending: c.store_keys.pending.key,
  rejected: c.store_keys.rejected.key,
  retired: c.store_keys.retired.key,
  audit: c.store_keys.audit.key,
  consolidationState: c.store_keys.consolidationState.key,
  off: c.store_keys.off.key,
  archive: c.store_keys.archive.key,
  proposals: c.store_keys.proposals.key,
  sessionPrefix: c.store_keys.SESSION_FACTS_PREFIX.key,
} as const

export const DEFAULT_BUDGET_CHARS: number = c.budget.default_chars
export const TIER_PRIORITY: Record<string, number> = c.budget.priority
export const AUDIT_LOG_KEEP: number = c.audit.keep
/** What `GET /memory/export` returns of the audit log at most. */
export const EXPORT_AUDIT_LIMIT = 10_000
