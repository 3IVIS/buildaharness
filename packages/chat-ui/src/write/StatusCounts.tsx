import { t } from '../messages/write'
import type { IssueCategory, Readiness } from '@buildaharness/aielia'

export interface OpenItem {
  id: string
  count: number
  /** What the count is of: `text` on a wide screen, `short` on a phone. */
  text: string
  short: string
  /** The issue groups that list them. */
  categories: IssueCategory[]
}

/** What is left before the article is ready, only the parts with something in them. */
export function openItems(r: Readiness, unchecked = 0): OpenItem[] {
  return [
    { id: 'unsourced', count: r.unsourcedFactualClaims, text: t('countUnsourced', { count: r.unsourcedFactualClaims }), short: t('countUnsourced', { count: r.unsourcedFactualClaims }), categories: ['unsupported'] },
    { id: 'doubtful', count: r.staleOrUnsupportedClaims, text: t('countStale', { count: r.staleOrUnsupportedClaims }), short: t('countDoubtful', { count: r.staleOrUnsupportedClaims }), categories: ['checkable', 'unsupported'] },
    { id: 'unchecked', count: unchecked, text: t('countNotChecked', { count: unchecked }), short: t('countUnchecked', { count: unchecked }), categories: ['checkable', 'unsupported'] },
    { id: 'comments', count: r.openComments, text: t('countOpenComments', { count: r.openComments }), short: t('countComments', { count: r.openComments }), categories: ['comments'] },
    { id: 'sections', count: r.sectionsNeedingReview, text: t('countSections', { count: r.sectionsNeedingReview }), short: t('countToReview', { count: r.sectionsNeedingReview }), categories: ['sections'] },
  ].filter((i) => i.count > 0) as OpenItem[]
}

/** The status line: each count opens the Issues list at its group. With nothing left and claims found, it says Ready. */
export function StatusCounts({ readiness, unchecked = 0, hasClaims, hasText, checked, onOpen }: { readiness: Readiness; unchecked?: number; hasClaims: boolean; hasText: boolean; /** The text on screen has been checked for claims. */ checked?: boolean; onOpen: (categories: IssueCategory[]) => void }): React.JSX.Element {
  const items = openItems(readiness, unchecked)
  const unknown = !hasClaims && hasText && !checked
  return (
    <span className="write__counts">
      {unknown && <span>{t('claimsNotFoundYet')}</span>}
      {checked && !hasClaims && hasText && <span>{t('noFactualClaims')}</span>}
      {items.map((i) => (
        <button key={i.id} type="button" className="write__count" aria-label={t('showInIssues', { text: i.text })} onClick={() => onOpen(i.categories)}>
          <span className="write__count-long">{i.text}</span><span className="write__count-short" aria-hidden="true">{i.short}</span>
        </button>
      ))}
      {!unknown && hasClaims && items.length === 0 && <span>{t('ready')}</span>}
    </span>
  )
}
