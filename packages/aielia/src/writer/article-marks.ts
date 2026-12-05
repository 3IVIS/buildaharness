import { sentenceAround, sentenceMarks, type MarkInput, type MarkTone } from '@buildaharness/runtime'
import type { ArticleMeta } from './article-model.js'
import { effectiveSourceStatus } from './article-rules.js'
import { currentLookup } from './article-verify.js'

/**
 * Where the page tints the text, and in which of three tones. Pure: a claim is marked only where its stored quote still stands at its stored
 * position in the text on screen, so text typed since the last save never gets a tint in the wrong place. The tint covers the whole sentence that
 * holds the claim. Two claims in one sentence share one tint, in the worse tone. Marks never overlap.
 *
 * ok (green): the claim is backed by its source. look (orange): it still needs a source, a check, or a better source (no source, not checked yet,
 * out of date, partly or not backed, or searched for and not found). bad (red): a source says the opposite.
 */

export type { MarkTone } from '@buildaharness/runtime'

export interface ClaimMark {
  /** The sentence the tint covers. */
  start: number
  end: number
  claimId: string
  tone: MarkTone
  /** The status shown to the writer, after the rules for stale and unchecked results. */
  status: string
}

export { sentenceAround }

export function claimMarks(meta: ArticleMeta, markdown: string): ClaimMark[] {
  const items: MarkInput[] = [...meta.claims].filter((x) => x.kind === 'factual').map((c) => {
    const status = effectiveSourceStatus(c, meta.sources)
    // A claim that was searched for and not backed has its own status; it still needs a source, so it is orange, not red.
    const searchedNone = status === 'none' && currentLookup(c)?.outcome !== undefined && currentLookup(c)?.outcome !== 'unavailable'
    // 'tried': looked for and nothing found. Still unbacked, but not the same as a claim nobody has looked at.
    const tone: MarkTone = status === 'contradicted' ? 'bad' : status === 'supported' && !c.needsRecheck ? 'ok' : searchedNone ? 'tried' : 'look'
    return { id: c.id, position: c.position, quote: c.quote, tone, status: searchedNone ? 'none_found' : status }
  })
  return sentenceMarks(markdown, items, sentenceAround)
}
