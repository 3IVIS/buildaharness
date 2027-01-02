import { t } from '../messages/write'
import { diffForDisplay, outlineToText, type VersionComparison } from '@buildaharness/aielia'

export interface Viewing {
  mode: 'view' | 'compare'
  index: number
  markdown: string
  diff?: VersionComparison
}

interface Props {
  viewing: Viewing
  statusLabel: Record<string, string>
  onRestore(index: number): void
}

/** An earlier version in the main text window: its text, or what changed between it and the article now. Read only; "Current" in the toggle goes back to the article. */
export function VersionView({ viewing, statusLabel, onRestore }: Props): React.JSX.Element {
  return (
    <div className="write__versionview" aria-label={t('versionDetail')}>
      <p className="write__muted">
        {viewing.mode === 'view' ? t('anEarlierVersionReadOnly') : viewing.diff && viewing.diff.changedLines === 0 ? t('theTextIsTheSame') : t('changedLinesRedWasIn', { value: viewing.diff?.changedLines ?? 0 })}{' '}
        <button type="button" className="write__link" onClick={() => onRestore(viewing.index)}>{t('restoreThisVersion')}</button>
      </p>
      {viewing.mode === 'view' ? (
        viewing.markdown.trim() ? <pre className="write__pre">{viewing.markdown}</pre> : <p className="write__muted">{t('thatVersionHasNoText')}</p>
      ) : (
        <>
          {viewing.diff?.changedLines !== 0 && <div className="write__pre write__diff" role="group" aria-label={t('changes')}>
            {diffForDisplay(viewing.diff?.text ?? []).map((l, i) => (
              <div key={i} className={`write__diffline write__diffline--${l.type}`}>
                {l.type === 'change'
                  ? l.parts.map((p, k) => (p.type === 'same' ? <span key={k}>{p.text}</span> : p.type === 'del' ? <del key={k} className="write__diff--del">{p.text}</del> : <ins key={k} className="write__diff--add">{p.text}</ins>))
                  : l.text}
              </div>
            ))}
          </div>}
          {(viewing.diff?.claims.length ?? 0) > 0 && <ul className="write__rows">{viewing.diff?.claims.map((c) => <li key={c.quote}><div className="write__rowmain">{c.quote}<div className="write__reason">{statusLabel[c.from] ?? t('notInArticle')} → {statusLabel[c.to] ?? t('notInArticle')}</div></div></li>)}</ul>}
          {(viewing.diff?.sources.length ?? 0) > 0 && <ul className="write__rows">{viewing.diff?.sources.map((x) => <li key={x.id}><div className="write__rowmain">{t('source')}{' '}{x.address ?? x.id}: {x.change}</div></li>)}</ul>}
        </>
      )}
    </div>
  )
}

/** The outline of an earlier version, read only: one heading per line, the way the outline of the article is written. */
export function VersionOutline({ viewing, onRestore }: { viewing: Viewing; onRestore(index: number): void }): React.JSX.Element {
  const text = outlineToText(viewing.markdown)
  return (
    <div className="write__versionview" aria-label={t('versionOutline')}>
      <p className="write__muted">
        {t('theOutlineOfAnEarlier')}{' '}
        <button type="button" className="write__link" onClick={() => onRestore(viewing.index)}>{t('restoreThisVersion')}</button>
      </p>
      {text ? <pre className="write__pre">{text}</pre> : <p className="write__muted">{t('thatVersionHasNoHeadings')}</p>}
    </div>
  )
}
