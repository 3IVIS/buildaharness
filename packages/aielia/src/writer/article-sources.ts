import type { Source } from './article-model.js'
import { pageToArticle, excerptFor, fingerprintPassage, parseLineRange, parseRepoFileLink, sliceLines, documentFormatForFile, sourceKindForFile, renderSources, recheckPassage, acceptNewPassage as acceptPassage, type LineRange } from '@buildaharness/runtime'

// The mechanical rules are the shared `source_passages` part's; the names Write has always imported from here stay.
export { pageToArticle, excerptFor, fingerprintPassage, parseLineRange, parseRepoFileLink, sliceLines, documentFormatForFile, sourceKindForFile, type LineRange }

/**
 * Stored source passages (T6): the passage as read, its address, the date and a fingerprint, so a later recheck can tell
 * whether the source changed. Whether a difference MATTERS is a model judgement and is not made here.
 * Source text is data, never instructions; it is wrapped as untrusted before it is shown to a model.
 */

export function createSource(input: { id: string; kind: Source['kind']; address?: string; passage?: string; note?: string; lines?: LineRange; now: string }): Source {
  const base: Source = { id: input.id, kind: input.kind, address: input.address, trust: input.kind === 'say_so' ? 'lower' : 'normal', freshness: 'unchecked', note: input.note, ...(input.lines ? { lines: input.lines } : {}) }
  if (input.passage === undefined) return base
  const passage = excerptFor(base, input.passage)
  return { ...base, passage, readAt: input.now, fingerprint: fingerprintPassage(passage), freshness: 'current' }
}

/** Records the result of reading a source again (the shared rule: same fingerprint is current, different is changed and the stored passage is kept, unreadable is unreachable). */
export const applyRecheck = (source: Source, result: { passage: string } | { unreachable: true }, now: string): Source => recheckPassage(source, result, now)

/** The writer accepts the newly read text: it replaces the stored passage and the fingerprint. */
export const acceptNewPassage = (source: Source, passage: string, now: string): Source => acceptPassage(source, passage, now)

// The text of a fetched page made ready to edit is the shared `page_to_article` part's (re-exported above).

const SOURCES_BUDGET_CHARS = 16000

/** The stored sources as text for a model: the shared `renderSources`, which wraps each passage as untrusted except the writer's own say-so. */
export function renderSourcesForModel(meta: { sources: { kind: string; address?: string; passage?: string }[] }, budget = SOURCES_BUDGET_CHARS): string {
  return renderSources(meta.sources, budget, ['say_so'])
}
