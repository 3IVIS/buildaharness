import { SETUP_GUIDES } from '@buildaharness/aielia'
import { OpenRouterConnect } from '../shared-ui/OpenRouterConnect'
import { t } from '../messages/key-notice'

interface Props {
  /** Opens the key setup (the same wizard first-run uses). */
  onAddKey: () => void
  /** Opens the recorded sample (no key, no model call). */
  onSample?: () => void
}

/**
 * Shown on the hosted browser trial until the visitor has added their own AI key. The page
 * underneath is a sample chat, so without this a first-time visitor can't tell that nothing
 * will answer until they bring a key.
 */
export function KeyNotice({ onAddKey, onSample }: Props): React.JSX.Element {
  return (
    <div className="key-notice" role="note">
      <div className="key-notice__text">
        <strong>{t('title')}</strong>
        <span>
          {t('body')}{' '}
          <a href={SETUP_GUIDES.openrouter.url} target="_blank" rel="noopener noreferrer">{t('guide')}</a>
          {onSample && <> · <button type="button" className="write__link key-notice__sample" onClick={onSample}>{t('sample')}</button></>}
        </span>
      </div>
      <div className="key-notice__actions">
        <OpenRouterConnect short />
        <button type="button" className="key-notice__button" onClick={onAddKey}>{t('addKey')}</button>
      </div>
    </div>
  )
}
