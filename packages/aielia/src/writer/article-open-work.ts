// What is still open before the article is handed to someone else, in words. Pure data, no node:* / DOM imports: the browser bundles it.
import { effectiveSourceStatus } from './article-rules.js'
import type { ArticleMeta } from './article-model.js'

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`

/** One line for each kind of open work, only those with something in them; empty when there is nothing. */
export function openWork(meta: ArticleMeta): string[] {
  const statuses = meta.claims.filter((c) => c.kind === 'factual').map((c) => effectiveSourceStatus(c, meta.sources))
  const count = (...wanted: string[]): number => statuses.filter((s) => wanted.includes(s)).length
  const comments = meta.comments.filter((c) => c.state === 'open').length
  const sections = meta.sections.filter((s) => s.review.state === 'needs_review').length
  const pending = meta.suggestions.filter((s) => s.state === 'pending').length
  return [
    [count('none'), (n: number) => `${plural(n, 'claim')} without a source`],
    [count('partly_supported'), (n: number) => `${n} partly supported`],
    [count('not_supported'), (n: number) => `${n} not supported`],
    [count('contradicted'), (n: number) => `${n} contradicted`],
    [count('stale'), (n: number) => `${n} out of date`],
    [count('attached', 'not_checked'), (n: number) => `${n} not checked`],
    [comments, (n: number) => `${plural(n, 'comment')} open`],
    [sections, (n: number) => `${plural(n, 'section')} to review`],
    [pending, (n: number) => `${plural(n, 'suggested change')} waiting`],
  ].flatMap(([n, say]) => ((n as number) > 0 ? [(say as (n: number) => string)(n as number)] : []))
}
