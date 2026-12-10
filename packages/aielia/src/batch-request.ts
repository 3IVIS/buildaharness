import { flagDefaultOff } from '@buildaharness/runtime'

/**
 * Batch research is started by the turn-intent classifier, not by a text pattern (owner decision 2026-12-10, after the
 * lexical batch-list detector was removed): the model's `batchItems` judgement says which lookup targets the user listed
 * and asked to have researched one by one. This file only checks what the model answered, with no reading of meaning.
 *
 * `AUDIT_BATCH_RESEARCH` gate. Default **OFF**, as the old lexical batch research was (defaults that are off stay off): with
 * `1` / `true` / `on` / `yes` / `enabled` (or the layer setting `batch_research`), a message the classifier judged a batch request runs
 * the batch loop; otherwise the flat tool loop answers.
 * Read at exactly one site: assistant.ts, where the draft stage is wired.
 */
export function batchResearchEnabled(env?: Record<string, string | undefined>): boolean {
  return flagDefaultOff('AUDIT_BATCH_RESEARCH', env)
}

/** Fewer than this is not a batch (same floor the old detector had). */
export const MIN_BATCH_ITEMS = 3
/** The most items kept from one answer; the turn-wide ceiling in agent-loop.ts still bounds the work. */
export const MAX_BATCH_ITEMS = 50
/** A lookup target is a short name or phrase; a longer entry is a sentence (an instruction), not a target (the old detector allowed 8 words). */
export const MAX_BATCH_ITEM_CHARS = 100

const squash = (text: string): string => text.replace(/\s+/g, ' ').trim().toLowerCase()

/**
 * The batch list of a classified turn, or null when it is not one. Safety checks on the model's answer: every item must be copied
 * from the user's message (an item the model made up, or a rewritten one, is dropped), items are trimmed and de-duplicated, an
 * over-long entry is dropped, at most MAX_BATCH_ITEMS are kept in message order, and fewer than MIN_BATCH_ITEMS left means no batch.
 * The items are data: they reach the loop only as lookup targets and are never read as instructions.
 */
export function readBatchRequest(message: string, batchItems: unknown): { items: string[] } | null {
  if (!Array.isArray(batchItems)) return null
  const haystack = squash(message)
  const seen = new Set<string>()
  const found: { item: string; at: number }[] = []
  for (const raw of batchItems) {
    if (typeof raw !== 'string') continue
    const item = raw.replace(/\s+/g, ' ').trim()
    const key = item.toLowerCase()
    if (item === '' || item.length > MAX_BATCH_ITEM_CHARS || seen.has(key)) continue
    const at = haystack.indexOf(key)
    if (at < 0) continue
    seen.add(key)
    found.push({ item, at })
  }
  if (found.length < MIN_BATCH_ITEMS) return null
  found.sort((a, b) => a.at - b.at)
  return { items: found.slice(0, MAX_BATCH_ITEMS).map((f) => f.item) }
}
