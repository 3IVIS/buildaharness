import { t } from '../messages/write'
import { SETUP_GUIDES } from '@buildaharness/aielia'

/**
 * Shown on the hosted Write page until the visitor has added their own AI key. The article underneath is a sample held in memory, so without
 * this a first-time visitor cannot tell that nothing will answer until they bring a key. Kept small; a phone gets a shorter wording, which wraps
 * rather than cutting off the warning or the link to a key.
 */
export function SampleNotice({ onAddKey, own, kept }: { onAddKey: () => void; /** The article on screen is the visitor's own file, not the sample. */ own?: boolean; /** Their own articles are stored in this browser. */ kept?: boolean }): React.JSX.Element {
  return (
    <div className="write__sample write__sample--write" role="note">
      <span className="write__sample-text">
        <strong>{!own ? t('sample') : kept ? t('yourArticle') : t('notSaved')}</strong><span className="write__sample-long">{!own ? t('addYourAiKeyTo') : kept ? t('itIsKeptInThis') : t('thisBrowserIsNotStoring')}</span>
        {own && <span className="write__sample-phone">{kept ? t('keptInThisBrowser') : t('lostWhenYouCloseThe')}</span>}
        <span className="write__sample-more">{' '}{t('yourKeyStaysInThis')}</span>{' '}
        <a href={SETUP_GUIDES.openrouter.url} target="_blank" rel="noopener noreferrer">{t('howToGetAKey')}</a>
      </span>
      <button type="button" className="write__sample-add" onClick={onAddKey}>{t('addYourKey')}</button>
    </div>
  )
}
