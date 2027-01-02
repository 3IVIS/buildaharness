import { pickCheckTargets } from '@buildaharness/runtime'
import { messages } from '@buildaharness/runtime/i18n'
import type { ArticleMeta, Claim } from './article-model.js'
import { effectiveSourceStatus } from './article-rules.js'

/**
 * Verifying claims (pure parts): which claims to take, and how a search that found nothing is said. The search, the reading and the model
 * check themselves are run by ArticleService.verifyClaims; whether a page backs a claim is the support check's judgement, never decided here.
 */

export type VerifyOutcome =
  | 'supported'
  | 'partly_supported'
  | 'contradicted'
  | 'not_supported'
  | 'no_source_found'
  | 'cannot_search'
  | 'search_failed'
  | 'could_not_check'

export interface VerifyEntry {
  claimId: string
  quote: string
  outcome: VerifyOutcome
  /** Addresses of pages found and kept as sources for the claim. */
  found: string[]
  reason?: string
}

export interface VerifyReport {
  entries: VerifyEntry[]
  /** Factual claims left for another run because of the limit. */
  leftOver: number
  /** The writer stopped the run: the entries are the claims checked before that. */
  stopped?: boolean
}

export const DEFAULT_VERIFY_LIMIT = 10
export const DEFAULT_VERIFY_PAGES = 3

/**
 * The claims to verify, in text order: the factual ones that are not already supported by a check that still counts. Named claims are taken
 * even when supported (the writer asked for them). At most `limit` are taken; the count of the rest is returned.
 */
export const verifyTargets = (meta: ArticleMeta, claimIds: readonly string[] | undefined, limit: number): { ids: string[]; leftOver: number } =>
  pickCheckTargets(meta.claims, claimIds, limit, (c) => effectiveSourceStatus(c, meta.sources) === 'supported')

/** The lookup that still applies to the claim (its text has not changed since), or undefined. */
export function currentLookup(claim: Claim): NonNullable<Claim['lookup']> | undefined {
  return claim.lookup && claim.lookup.claimText === claim.quote ? claim.lookup : undefined
}

const english = {
  notSearched: 'Not searched: this browser cannot search the web ({day}).',
  nothingNew: 'No source found: searched the web on {day} and nothing came back that was not already used.',
  noneBacks: { one: 'No source found: searched on {day}, read {count} page, none of them backs it.', other: 'No source found: searched on {day}, read {count} pages, none of them backs it.' },
  noClaimsLeft: 'There are no factual claims left to verify.',
  backed: '{count} backed',
  partlyBacked: '{count} partly backed',
  contradictedBy: '{count} contradicted by a source',
  notBackedIt: '{count} not backed by the sources it has',
  noSourceFound: '{count} with no source found',
  notSearchedHere: '{count} not searched (no web search here)',
  searchFailedFor: '{count} where the search failed',
  couldNotCheckN: '{count} that could not be checked',
  contradicted: '{count} contradicted',
  notBackedTheir: '{count} not backed by their sources',
  withNoSource: '{count} with no source',
  sourceUnchecked: '{count} with a source not checked yet',
  lookedNone: { one: 'Looked at {count} claim, none backed', other: 'Looked at {count} claims, none backed' },
  lookedAt: { one: 'Looked at {count} claim', other: 'Looked at {count} claims' },
  nothingCanLook: 'Nothing could look anything up here: attach a repository in the chat pane, or add a search key and a page proxy in Settings.',
  moreLeft: '{left} more claims are left; each run takes {count}, so run it again for the rest.',
  wholeArticle: { one: 'The whole article, {count} factual claim: {parts}.', other: 'The whole article, {count} factual claims: {parts}.' },
}
const t = messages('aielia.article-verify', english)

/** What the page says about a claim that was looked for and not backed; undefined when there was no lookup or sources have since been attached. */
export function lookupNote(claim: Claim, hasSources: boolean): string | undefined {
  const l = currentLookup(claim)
  if (!l || hasSources) return undefined
  const day = l.at.slice(0, 10)
  if (l.outcome === 'unavailable') return t('notSearched', { day })
  if (l.outcome === 'no_results') return t('nothingNew', { day })
  return t('noneBacks', { day, count: l.tried.length })
}

/** One sentence for the chat or a notice about a finished run. */
export function summarizeVerify(report: VerifyReport): string {
  if (report.entries.length === 0) return t('noClaimsLeft')
  const count = (o: VerifyOutcome): number => report.entries.filter((e) => e.outcome === o).length
  const parts = [
    count('supported') && t('backed', { count: count('supported') }),
    count('partly_supported') && t('partlyBacked', { count: count('partly_supported') }),
    count('contradicted') && t('contradictedBy', { count: count('contradicted') }),
    count('not_supported') && t('notBackedIt', { count: count('not_supported') }),
    count('no_source_found') && t('noSourceFound', { count: count('no_source_found') }),
    count('cannot_search') && t('notSearchedHere', { count: count('cannot_search') }),
    count('search_failed') && t('searchFailedFor', { count: count('search_failed') }),
    count('could_not_check') && t('couldNotCheckN', { count: count('could_not_check') }),
  ].filter(Boolean)
  const backed = count('supported') + count('partly_supported')
  const n = report.entries.length
  // "Verified" is only said of claims a source backed; otherwise the run only looked.
  const head = backed === 0 ? t('lookedNone', { count: n }) : t('lookedAt', { count: n })
  const why = count('cannot_search') > 0 ? ` ${t('nothingCanLook')}` : ''
  return `${head}: ${parts.join(', ')}.${why}${report.leftOver > 0 ? ` ${t('moreLeft', { left: report.leftOver, count: n })}` : ''}`
}

/**
 * Where the whole article stands, from its records: a run only looks at some claims (a limit, or the ones already backed are skipped), so a later
 * run's summary alone would read as if it were the result for the whole article. Empty when the article has no factual claims.
 */
export function summarizeArticleSources(meta: ArticleMeta): string {
  const factual = meta.claims.filter((c) => c.kind === 'factual')
  if (factual.length === 0) return ''
  const n = (pred: (s: ReturnType<typeof effectiveSourceStatus>) => boolean): number => factual.filter((c) => pred(effectiveSourceStatus(c, meta.sources))).length
  const parts = [
    n((s) => s === 'supported') && t('backed', { count: n((s) => s === 'supported') }),
    n((s) => s === 'partly_supported') && t('partlyBacked', { count: n((s) => s === 'partly_supported') }),
    n((s) => s === 'contradicted') && t('contradicted', { count: n((s) => s === 'contradicted') }),
    n((s) => s === 'not_supported') && t('notBackedTheir', { count: n((s) => s === 'not_supported') }),
    n((s) => s === 'none') && t('withNoSource', { count: n((s) => s === 'none') }),
    n((s) => s === 'attached' || s === 'not_checked' || s === 'stale') && t('sourceUnchecked', { count: n((s) => s === 'attached' || s === 'not_checked' || s === 'stale') }),
  ].filter(Boolean)
  return t('wholeArticle', { count: factual.length, parts: parts.join(', ') })
}
