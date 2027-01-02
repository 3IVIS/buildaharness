import { t } from '../messages/shared-more'
import { PRIVACY_URL, TERMS_URL } from '@buildaharness/aielia'
import { ProxyNotice } from './ProxyNotice'

/**
 * The page a screen shows while it is being set up: its header, one card with what is asked for, and what is agreed to by using it.
 * `title` is what follows the brand name (the screen's name, or the app switcher).
 */
export function SetupScreen({ title, className, children }: { title: React.ReactNode; className?: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <div className={`write write--setup${className ? ` ${className}` : ''}`}>
      <header className="write__bar">
        <h1 className="write__title"><a className="brand-link" href="https://myaielia.com" target="_blank" rel="noopener noreferrer" title={t('goToMyaieliaCom')}>{t('aielia')}</a> {title}</h1>
        <span className="write__badge" title={t('earlyStageAlphaSoftwareExpect')}>{t('alpha')}</span>
      </header>
      <main className="write__setup">
        <div className="write__setupcard">{children}</div>
        <div className="write__setupfoot">
          <ProxyNotice bare />
          <p>{t('byUsingAieliaYouAgree')}{' '}<a href={TERMS_URL} target="_blank" rel="noreferrer">{t('terms')}</a>{' '}{t('andAcknowledgeThe')}{' '}<a href={PRIVACY_URL} target="_blank" rel="noreferrer">{t('privacyPolicy')}</a>.</p>
        </div>
      </main>
    </div>
  )
}
