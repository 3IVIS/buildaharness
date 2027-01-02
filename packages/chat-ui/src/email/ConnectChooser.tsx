import { t } from '../messages/email'
import type { AccountRecord } from '@buildaharness/aielia'
import './local-setup.css'

export type ConnectRoute = 'apple_mail' | 'imap'

interface Props {
  /** Accounts already connected: opened with one click, no sign-in. */
  saved: AccountRecord[]
  /** False off macOS: the Apple Mail route is listed with the reason, not hidden. */
  appleMailAvailable: boolean
  onPick: (route: ConnectRoute) => void
  onOpenSaved: (id: string) => void
  onCancel: () => void
}

/** The routes that are planned but not built yet are listed with a plain reason, so the list shows everything the app will do. */
const LATER: Array<{ label: string; why: string }> = [
  { get label() { return t('gmailLabel') }, get why() { return t('gmailWhy') } },
  { get label() { return t('outlookLabel') }, get why() { return t('outlookWhy') } },
  { get label() { return t('protonLabel') }, get why() { return t('protonWhy') } },
  { get label() { return t('importFileLabel') }, get why() { return t('importFileWhy') } },
]

function Row({ title, detail, onClick, disabled, badge }: { title: string; detail: string; onClick?: () => void; disabled?: boolean; badge?: string }): React.JSX.Element {
  return (
    <li className={`connect-row${disabled ? ' is-disabled' : ''}`}>
      <div className="connect-row__text">
        <button type="button" className="connect-row__title" disabled={disabled} onClick={onClick}>{title}</button>
        <p className="connect-row__detail">{detail}</p>
      </div>
      {badge && <span className="connect-row__badge">{badge}</span>}
    </li>
  )
}

/** One list of every way to connect mail, in three groups: accounts already connected, ways to connect now, ways that are coming. */
export function ConnectChooser({ saved, appleMailAvailable, onPick, onOpenSaved, onCancel }: Props): React.JSX.Element {
  return (
    <section className="local-setup" aria-label={t('connectYourMail')}>
      <h2>{t('connectYourMail')}</h2>
      <p className="local-setup__lead">{t('chooseHowAieliaShouldReach')}</p>

      {saved.length > 0 && (
        <div className="connect-group">
          <h3>{t('yourAccounts')}</h3>
          <ul className="connect-list">
            {saved.map((a) => <Row key={a.id} title={t('open', { displayName: a.displayName })} detail={t('alreadySignedIn')} onClick={() => onOpenSaved(a.id)} />)}
          </ul>
        </div>
      )}

      <div className="connect-group">
        <h3>{t('connectNow')}</h3>
        <ul className="connect-list">
          <Row
            title={t('mailAlreadyOnThisComputer')}
            detail={appleMailAvailable ? t('readsDownloaded') : t('macOnly')}
            disabled={!appleMailAvailable} onClick={() => onPick('apple_mail')}
          />
          <Row
            title={t('otherProvider')}
            detail={t('appPasswordHint')}
            onClick={() => onPick('imap')}
          />
        </ul>
      </div>

      <div className="connect-group">
        <h3>{t('coming')}</h3>
        <ul className="connect-list">
          {LATER.map((l) => <Row key={l.label} title={l.label} detail={l.why} disabled badge={t('notYet')} />)}
        </ul>
      </div>

      <div className="local-setup__actions local-setup__actions--quiet"><button type="button" onClick={onCancel}>{t('back')}</button></div>
    </section>
  )
}
