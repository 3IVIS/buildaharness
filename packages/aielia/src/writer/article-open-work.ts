// What is still open before the article is handed to someone else, in words. Pure data, no node:* / DOM imports: the browser bundles it.
import { messages } from '@buildaharness/runtime/i18n'
import { effectiveSourceStatus } from './article-rules.js'
import type { ArticleMeta } from './article-model.js'

const english = {
  claimsWithoutSource: { one: '{count} claim without a source', other: '{count} claims without a source' },
  partlySupported: '{count} partly supported',
  notSupported: '{count} not supported',
  contradicted: '{count} contradicted',
  outOfDate: '{count} out of date',
  notChecked: '{count} not checked',
  commentsOpen: { one: '{count} comment open', other: '{count} comments open' },
  sectionsToReview: { one: '{count} section to review', other: '{count} sections to review' },
  changesWaiting: { one: '{count} suggested change waiting', other: '{count} suggested changes waiting' },
}
const t = messages('aielia.article-open-work', english)

/** One line for each kind of open work, only those with something in them; empty when there is nothing. */
export function openWork(meta: ArticleMeta): string[] {
  const statuses = meta.claims.filter((c) => c.kind === 'factual').map((c) => effectiveSourceStatus(c, meta.sources))
  const count = (...wanted: string[]): number => statuses.filter((s) => wanted.includes(s)).length
  const comments = meta.comments.filter((c) => c.state === 'open').length
  const sections = meta.sections.filter((s) => s.review.state === 'needs_review').length
  const pending = meta.suggestions.filter((s) => s.state === 'pending').length
  return [
    [count('none'), (n: number) => t('claimsWithoutSource', { count: n })],
    [count('partly_supported'), (n: number) => t('partlySupported', { count: n })],
    [count('not_supported'), (n: number) => t('notSupported', { count: n })],
    [count('contradicted'), (n: number) => t('contradicted', { count: n })],
    [count('stale'), (n: number) => t('outOfDate', { count: n })],
    [count('attached', 'not_checked'), (n: number) => t('notChecked', { count: n })],
    [comments, (n: number) => t('commentsOpen', { count: n })],
    [sections, (n: number) => t('sectionsToReview', { count: n })],
    [pending, (n: number) => t('changesWaiting', { count: n })],
  ].flatMap(([n, say]) => ((n as number) > 0 ? [(say as (n: number) => string)(n as number)] : []))
}
