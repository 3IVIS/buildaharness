import { useState } from 'react'
import { IMAP_PRESETS, ImapSignInError, type ImapSignInInput, type ImapSuggestion } from '@buildaharness/aielia'
import { monitorLog } from './monitor'
import { forgetKept, getKept, setKept, useKept } from './kept'
import './local-setup.css'

interface Props {
  /** Signs in and returns when the account is ready; rejects with an `ImapSignInError` carrying a sentence for the owner. */
  onSubmit: (input: ImapSignInInput) => Promise<void>
  onCancel: () => void
  /** Reads the server settings of the accounts in Apple Mail (never their passwords), so only the password has to be typed. Absent off macOS. */
  loadSuggestions?: () => Promise<ImapSuggestion[]>
}

const OTHER = 'other'

/**
 * Sign in to an IMAP account with an app password. The password lives in this field only until Test and connect is pressed: it goes straight to Rust's
 * keychain and the field is cleared, whatever the outcome. It is never logged (the monitor shows "(hidden)" for a password field).
 */
export function ImapSignInForm({ onSubmit, onCancel, loadSuggestions }: Props): React.JSX.Element {
  // Everything but the password is kept when the form is left, so it need not be typed again; a sign-in still running keeps its outcome.
  const [preset, setPreset] = useKept<string>('imap', 'preset', () => IMAP_PRESETS[0]!.id)
  const [address, setAddress] = useKept<string>('imap', 'address', () => '')
  const [password, setPassword] = useState('')
  const [imapHost, setImapHost] = useKept<string>('imap', 'imapHost', () => '')
  const [smtpHost, setSmtpHost] = useKept<string>('imap', 'smtpHost', () => '')
  const [days, setDays] = useKept<7 | 30 | 90 | 365>('imap', 'days', () => 30)
  const [user, setUser] = useKept<string>('imap', 'user', () => '')
  const [suggestions, setSuggestions] = useState<ImapSuggestion[] | undefined>()
  const [suggestError, setSuggestError] = useState<string | undefined>()
  const [busy, setBusy] = useKept<boolean>('imap', 'busy', () => false)
  const [error, setError] = useKept<string | undefined>('imap', 'error', () => undefined)
  const typed = preset === OTHER

  const fill = (g: ImapSuggestion): void => {
    monitorLog('imap_form_filled_from_mail', { preset: g.preset ?? 'other' })
    setPreset(g.preset ?? OTHER); setImapHost(g.imapHost); setSmtpHost(g.smtpHost); setAddress(g.address); setUser(g.user !== g.address ? g.user : '')
    setSuggestions(undefined); setError(undefined)
  }
  const askMail = async (): Promise<void> => {
    if (!loadSuggestions) return
    setSuggestError(undefined)
    try { setSuggestions(await loadSuggestions()) } catch (e) { setSuggestError(e instanceof Error ? e.message : String(e)) }
  }

  const submit = async (): Promise<void> => {
    if (getKept('imap', 'busy', () => false)) return
    setKept('imap', 'busy', true, () => false); setError(undefined)
    monitorLog('imap_sign_in_started', { preset: typed ? 'other' : preset })
    try {
      await onSubmit({ ...(typed ? { imapHost, smtpHost } : { preset }), address, ...(user ? { user } : {}), password, windowDays: days })
      monitorLog('imap_sign_in_done', { preset: typed ? 'other' : preset })
      forgetKept('imap') // signed in: the next account starts from an empty form
    } catch (e) {
      const code = e instanceof ImapSignInError ? e.code : 'unknown'
      monitorLog('imap_sign_in_failed', { code })
      setError(e instanceof Error ? e.message : String(e))
    } finally { setPassword(''); setBusy(false) }
  }

  return (
    <section className="local-setup" aria-label="Sign in with an app password">
      <h2>Sign in with an app password</h2>
      <p className="local-setup__note">Most providers need an app password, made in your account&apos;s security settings, not your normal password. It is kept in this computer&apos;s keychain and never shown again.</p>
      {loadSuggestions && (
        <div className="connect-group">
          <p><button type="button" onClick={() => void askMail()} disabled={busy}>Fill in from an account in Apple Mail</button></p>
          <p className="local-setup__note">Takes the address and server names from Mail. Mail does not share passwords, so you still type the app password.</p>
          {suggestError && <p role="alert">Could not ask Mail: {suggestError}</p>}
          {suggestions && (
            <ul className="connect-list" aria-label="Accounts in Apple Mail">
              {suggestions.length === 0 && <li className="connect-row"><p className="connect-row__detail">Mail has no accounts.</p></li>}
              {suggestions.map((g) => (
                <li key={g.accountId} className={`connect-row${g.supported ? '' : ' is-disabled'}`}>
                  <div className="connect-row__text">
                    <button type="button" className="connect-row__title" disabled={!g.supported} onClick={() => fill(g)}>{g.label}{g.address && g.address !== g.label ? ` (${g.address})` : ''}</button>
                    <p className="connect-row__detail">{g.supported ? `Server ${g.imapHost}` : g.reason}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <form onSubmit={(e) => { e.preventDefault(); void submit() }} className="local-setup__form">
        <label>Mail provider{' '}
          <select value={preset} onChange={(e) => setPreset(e.target.value)} disabled={busy}>
            {IMAP_PRESETS.map((p) => <option key={p.id} value={p.id}>{p.label}{p.status === 'untested' ? ' (not yet tried)' : ''}</option>)}
            <option value={OTHER}>Another server</option>
          </select>
        </label>
        {typed && (
          <>
            <label>Incoming server (IMAP){' '}<input value={imapHost} onChange={(e) => setImapHost(e.target.value)} placeholder="imap.example.com" disabled={busy} autoCapitalize="off" spellCheck={false} /></label>
            <label>Outgoing server (SMTP){' '}<input value={smtpHost} onChange={(e) => setSmtpHost(e.target.value)} placeholder="smtp.example.com (optional)" disabled={busy} autoCapitalize="off" spellCheck={false} /></label>
            <p className="local-setup__note">Only servers that use the secure ports (993 and 465) work.</p>
          </>
        )}
        <label>Email address{' '}<input type="email" value={address} onChange={(e) => setAddress(e.target.value)} autoComplete="username" disabled={busy} /></label>
        {user && <label>User name{' '}<input value={user} onChange={(e) => setUser(e.target.value)} disabled={busy} autoCapitalize="off" spellCheck={false} /></label>}
        <label>App password{' '}<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="off" disabled={busy} /></label>
        <label>Read the last{' '}
          <select value={days} onChange={(e) => setDays(Number(e.target.value) as 7 | 30 | 90 | 365)} disabled={busy}>
            <option value={7}>7 days</option><option value={30}>30 days</option><option value={90}>90 days</option><option value={365}>year</option>
          </select>
        </label>
        {error && <p role="alert">{error}</p>}
        {busy && <p role="status">Signing in and reading your folders…</p>}
        <p>
          <button type="submit" className="reply__primary" disabled={busy || !address || !password}>Test and connect</button>
          {' '}<button type="button" onClick={onCancel} disabled={busy}>Back</button>
        </p>
      </form>
      <p className="local-setup__note">Only mail from the period you choose is downloaded, and only the start of each message (not large attachments) until you open it. Older mail is never fetched, so it stays light on your network data.</p>
      <p className="local-setup__note">None of this account&apos;s text goes to the AI until you allow it, with the &quot;Let Aielia read this mail&quot; button on the mailbox or in Email settings.</p>
      <p className="local-setup__note">Aielia can show and move your mail. Sending and permanent deleting are switched off for this account until you turn them on in Settings.</p>
    </section>
  )
}
