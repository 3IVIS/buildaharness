import { collectIssueBatches, issueCount as countIssues, recordInRange, renderIssueLines } from '@buildaharness/runtime'
import { messages } from '@buildaharness/runtime/i18n'
import { currentLookup } from './article-verify.js'
import type { ArticleMeta, Claim } from './article-model.js'
import { effectiveSourceStatus } from './article-rules.js'
import { sourcesForClaim } from './article-support.js'

/**
 * Issues in batches. Everything that needs the writer's attention is grouped by what it is, so it can be dealt with one category at a time
 * or all together. This module only decides which items belong to which category (from the article's own records, no language judgement);
 * the service runs the batch actions.
 *
 *  suggestions   suggested changes waiting for Accept or Reject
 *  comments      open reviewer comments the writer can act on (comments in conflict are listed apart: they need the writer's choice)
 *  checkable     factual claims with a stored source passage that have not been checked, or whose check no longer applies
 *  unsupported   factual claims with no source, or that their source does not support
 *  sections      sections marked as needing review
 *  links         links Aielia proposed (between sections, and between claims and sources) that wait for the writer
 *  stale         suggestions that can no longer be applied because the text under them changed
 */

export type IssueCategory = 'suggestions' | 'comments' | 'checkable' | 'unsupported' | 'sections' | 'links' | 'stale'

export interface IssueItem {
  id: string
  label: string
  detail?: string
}

export interface IssueBatch {
  category: IssueCategory
  title: string
  items: IssueItem[]
  /** Open comments that conflict with each other. Not part of any batch action. */
  needsYourChoice?: IssueItem[]
}

const english = {
  suggestions: 'Suggested changes',
  comments: 'Reviewer comments',
  checkable: 'Claims to check',
  unsupported: 'Claims without support',
  sections: 'Sections to review',
  links: 'Links to confirm',
  stale: 'Suggestions that no longer fit',
  noSourceSearched: 'no source found when searched',
  noSource: 'no source',
  noPassage: 'no passage to check against',
  detailNotSupported: 'not supported',
  detailContradicted: 'contradicted',
  detailPartly: 'partly supported',
}
const t = messages('aielia.article-issues', english)

const CATEGORY_TITLE: Record<IssueCategory, string> = {
  get suggestions() { return t('suggestions') },
  get comments() { return t('comments') },
  get checkable() { return t('checkable') },
  get unsupported() { return t('unsupported') },
  get sections() { return t('sections') },
  get links() { return t('links') },
  get stale() { return t('stale') },
}

export const ISSUE_CATEGORIES: IssueCategory[] = ['suggestions', 'comments', 'checkable', 'unsupported', 'sections', 'links', 'stale']

/** The factual claims that can be checked right now: a stored passage is attached and nothing valid has been said about the claim yet. */
export function checkableClaims(meta: ArticleMeta): Claim[] {
  return meta.claims.filter((c) => {
    if (c.kind !== 'factual') return false
    const withPassage = sourcesForClaim(meta, c.id).some((s) => s.passage?.trim())
    if (!withPassage) return false
    const status = effectiveSourceStatus(c, meta.sources)
    return status === 'attached' || status === 'not_checked' || status === 'stale' || c.needsRecheck === true
  })
}

/** The factual claims that are not backed and cannot be checked now: no source, a source with no passage to read, or a source that does not support them. */
export function unsupportedClaims(meta: ArticleMeta): Claim[] {
  const checkable = new Set(checkableClaims(meta).map((c) => c.id))
  return meta.claims.filter((c) => c.kind === 'factual' && !checkable.has(c.id) && effectiveSourceStatus(c, meta.sources) !== 'supported')
}

function unsupportedDetail(meta: ArticleMeta, c: Claim): string {
  const status = effectiveSourceStatus(c, meta.sources)
  if (status === 'none') return currentLookup(c) && currentLookup(c)?.outcome !== 'unavailable' ? t('noSourceSearched') : t('noSource')
  if (status === 'attached' || status === 'not_checked' || status === 'stale') return t('noPassage')
  if (status === 'not_supported') return t('detailNotSupported')
  if (status === 'contradicted') return t('detailContradicted')
  if (status === 'partly_supported') return t('detailPartly')
  return status.replace('_', ' ')
}

export const collectIssues = (meta: ArticleMeta): IssueBatch[] =>
  collectIssueBatches<ArticleMeta, Claim>(meta, { checkable: checkableClaims, unsupported: unsupportedClaims, unsupportedDetail, titles: CATEGORY_TITLE }) as IssueBatch[]

export const issueCount = (batches: readonly IssueBatch[]): number => countIssues(batches)

/**
 * What is left before the article is ready, as plain lines for the answering model, so "what is left?" is answered from the article's own
 * records and not from a guess. At most a few items per group; empty when nothing is open.
 */
export const renderIssuesForChat = (meta: ArticleMeta, perGroup = 15): string => renderIssueLines(collectIssues(meta), "needs the writer's choice: ", perGroup)

/**
 * The article's records cut down to what bears on one piece of text, so `collectIssues` on the result lists only the issues there: suggestions and
 * comments on that text, claims in it, and the section it is in (with the links that start from that section or from a claim in the text).
 */
export const issuesInRange = (meta: ArticleMeta, range: { start: number; end: number }): ArticleMeta => recordInRange(meta, range)
