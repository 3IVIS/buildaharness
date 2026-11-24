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
  { label: 'Gmail', why: 'Signing in with Google is coming. Until then, Gmail works with an app password under "Another mail provider", or through Apple Mail.' },
  { label: 'Outlook or Microsoft 365', why: 'Signing in with Microsoft is coming. Until then, use Apple Mail on this Mac.' },
  { label: 'Proton Mail', why: 'Needs Proton Bridge running on this computer. Coming.' },
  { label: 'Import a file', why: 'Reading .eml and mbox files is coming.' },
]

/** One list of every way to connect mail. One primary action per row. */
export function ConnectChooser({ saved, appleMailAvailable, onPick, onOpenSaved, onCancel }: Props): React.JSX.Element {
  return (
    <section className="local-setup" aria-label="Connect your mail">
      <h2>Connect your mail</h2>
      {saved.length > 0 && (
        <>
          <h3>Your accounts</h3>
          <ul className="local-setup__accounts">
            {saved.map((a) => (
              <li key={a.id}><button type="button" onClick={() => onOpenSaved(a.id)}>Open {a.displayName}</button></li>
            ))}
          </ul>
        </>
      )}
      <h3>Add an account</h3>
      <ul className="local-setup__accounts">
        <li>
          <button type="button" disabled={!appleMailAvailable} onClick={() => onPick('apple_mail')}>Mail already on this computer (Apple Mail)</button>
          <span className="local-setup__note"> {appleMailAvailable ? 'Read-only. No sign-in: it reads what Mail has already downloaded.' : 'Works on a Mac.'}</span>
        </li>
        <li>
          <button type="button" onClick={() => onPick('imap')}>iCloud, Fastmail, Yahoo or another mail provider</button>
          <span className="local-setup__note"> Sign in with an app password. Aielia can read and move mail. Sending and deleting stay off until you switch them on.</span>
        </li>
        {LATER.map((l) => (
          <li key={l.label}><button type="button" disabled>{l.label}</button><span className="local-setup__note"> {l.why}</span></li>
        ))}
      </ul>
      <p><button type="button" onClick={onCancel}>Back</button></p>
    </section>
  )
}
