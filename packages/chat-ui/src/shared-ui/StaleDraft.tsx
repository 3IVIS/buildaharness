/** Said under a field whose stored value changed while the person was typing: both are shown and the person picks. */
export function StaleDraft({ saved, typed, onKeepMine, onUseSaved, keepLabel = t('keepMine'), focused = false }: { saved: string; typed?: string; onKeepMine?: () => void; onUseSaved: () => void; keepLabel?: string; /** The field itself shows what was typed. */ focused?: boolean }): React.JSX.Element {
  // A press on a button must not leave the field first (which would take this away).
  const keep = (e: React.MouseEvent): void => e.preventDefault()
  return (
    <span className="write__reason stale-draft" role="status">
      {t('thisChangedWhileYouWere', { saved })}{typed !== undefined && !focused && <>{' '}{t('youTyped', { typed })}</>}{' '}
      {onKeepMine && <button type="button" className="write__link" onMouseDown={keep} onClick={onKeepMine}>{keepLabel}</button>}{' '}
      <button type="button" className="write__link" onMouseDown={keep} onClick={onUseSaved}>{t('useTheSavedOne')}</button>
    </span>
  )
}import { t } from '../messages/shared-more'

