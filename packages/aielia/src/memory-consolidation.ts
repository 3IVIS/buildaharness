import {
  DEFAULT_MEMORY_RETENTION_DAYS as CORE_DEFAULT_RETENTION_DAYS, proposeConsolidationOps, findArchiveCandidates as coreFindArchiveCandidates, CONSOLIDATION_SYSTEM_PROMPT,
  type ProposalKind, type ConsolidationProposal, type ConsolidationState, type RawProposal, type ConsolidationInput,
} from '@buildaharness/runtime'
import type { UserFact } from './fact-extraction.js'

/**
 * Memory consolidation and staged forgetting (M5 of the agent memory framework plan).
 *
 * The proposal types, the bounded model pass that PROPOSES changes and the deterministic archive rule are the shared part
 * (`packages/runtime/src/parts/fact-memory-consolidation.ts`, layer 4 of `parts.fact_memory`). This file keeps what is the
 * app's: the two environment flags and the `UserFact` type the archive rule runs over. Applying a proposal lives in
 * MemoryService (the only place allowed to write the durable store, through `commitDurable`, which writes the audit log).
 * Nothing here writes anything.
 */
export { proposeConsolidationOps, CONSOLIDATION_SYSTEM_PROMPT }
export type { ProposalKind, ConsolidationProposal, ConsolidationState, RawProposal, ConsolidationInput }

/** `AUDIT_MEMORY_CONSOLIDATION`: default OFF; `1/true/on/yes/enabled` enables. Read fresh each call. */
export function memoryConsolidationEnabled(env?: Record<string, string | undefined>): boolean {
  const source = env ?? (typeof process !== 'undefined' ? process.env : {})
  return ['1', 'true', 'on', 'yes', 'enabled'].includes(String(source.AUDIT_MEMORY_CONSOLIDATION ?? '').trim().toLowerCase())
}

/** D4: retention window, start 90 days, to be calibrated. `AUDIT_MEMORY_RETENTION_DAYS` overrides (a positive number). */
export const DEFAULT_MEMORY_RETENTION_DAYS = CORE_DEFAULT_RETENTION_DAYS
export function memoryRetentionDays(env?: Record<string, string | undefined>): number {
  const source = env ?? (typeof process !== 'undefined' ? process.env : {})
  const n = Number(source.AUDIT_MEMORY_RETENTION_DAYS)
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_MEMORY_RETENTION_DAYS
}

/** The shared archive rule over the app's facts. */
export function findArchiveCandidates(facts: UserFact[], nowMs: number, windowDays: number): UserFact[] {
  return coreFindArchiveCandidates(facts, nowMs, windowDays)
}
