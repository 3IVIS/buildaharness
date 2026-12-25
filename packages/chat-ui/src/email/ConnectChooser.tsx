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
  { label: 'Gmail', why: 'Signing in with Google is coming. Until then Gmail works with an app password (choose "another mail provider" above), or through Apple Mail.' },
  { label: 'Outlook or Microsoft 365', why: 'Signing in with Microsoft is coming. Until then, use Apple Mail on this Mac.' },
  { label: 'Proton Mail', why: 'Needs Proton Bridge running on this computer.' },
  { label: 'Import a file', why: 'Reading .eml and mbox files.' },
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
    <section className="local-setup" aria-label="Connect your mail">
      <h2>Connect your mail</h2>
      <p className="local-setup__lead">Choose how Aielia should reach your mail. It can show and move mail. The AI reads none of it, and nothing is sent or deleted, until you allow it.</p>

      {saved.length > 0 && (
        <div className="connect-group">
          <h3>Your accounts</h3>
          <ul className="connect-list">
            {saved.map((a) => <Row key={a.id} title={`Open ${a.displayName}`} detail="Already signed in. Opens straight away." onClick={() => onOpenSaved(a.id)} />)}
          </ul>
        </div>
      )}

      <div className="connect-group">
        <h3>Connect now</h3>
        <ul className="connect-list">
          <Row
            title="Mail already on this computer (Apple Mail)"
            detail={appleMailAvailable ? 'No sign-in. Reads what Mail has already downloaded. Read-only.' : 'Works on a Mac only.'}
            disabled={!appleMailAvailable} onClick={() => onPick('apple_mail')}
          />
          <Row
            title="iCloud, Fastmail, Yahoo or another mail provider"
            detail="Sign in with an app password made in your account's security settings. Works for most providers, including Gmail."
            onClick={() => onPick('imap')}
          />
        </ul>
      </div>

      <div className="connect-group">
        <h3>Coming</h3>
        <ul className="connect-list">
          {LATER.map((l) => <Row key={l.label} title={l.label} detail={l.why} disabled badge="Not yet" />)}
        </ul>
      </div>

      <div className="local-setup__actions local-setup__actions--quiet"><button type="button" onClick={onCancel}>Back</button></div>
    </section>
  )
}
