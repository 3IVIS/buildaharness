import { t } from '../messages/escalation'

interface Props {
  reason: string
  onRetry?: () => void
  /** For a halt that only a setting lifts (a reached spend limit): the way there, in place of trying again. */
  onSettings?: () => void
}

export function EscalationBanner({ reason, onRetry, onSettings }: Props): React.JSX.Element {
  return (
    <div className="escalation-banner">
      <div className="escalation-banner__title">{t('title')}</div>
      <div className="escalation-banner__reason">{reason}</div>
      {onSettings && <button type="button" className="escalation-banner__retry" onClick={onSettings}>{t('openSettings')}</button>}
      {onRetry && !onSettings && (
        <button type="button" className="escalation-banner__retry" onClick={onRetry}>
          {t('tryAgain')}
        </button>
      )}
    </div>
  )
}
