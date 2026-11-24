import { useState } from 'react'
import { IMAP_PRESETS, ImapSignInError, type ImapSignInInput } from '@buildaharness/aielia'
import { monitorLog } from './monitor'
import './local-setup.css'

interface Props {
  /** Signs in and returns when the account is ready; rejects with an `ImapSignInError` carrying a sentence for the owner. */
  onSubmit: (input: ImapSignInInput) => Promise<void>
  onCancel: () => void
}

const OTHER = 'other'

/**
 * Sign in to an IMAP account with an app password. The password lives in this field only until Test and connect is pressed: it goes straight to Rust's
 * keychain and the field is cleared, whatever the outcome. It is never logged (the monitor shows "(hidden)" for a password field).
 */
export function ImapSignInForm({ onSubmit, onCancel }: Props): React.JSX.Element {
  const [preset, setPreset] = useState(IMAP_PRESETS[0]!.id)
  const [address, setAddress] = useState('')
  const [password, setPassword] = useState('')
  const [imapHost, setImapHost] = useState('')
  const [smtpHost, setSmtpHost] = useState('')
  const [days, setDays] = useState<7 | 30 | 90 | 365>(30)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | undefined>()
  const typed = preset === OTHER

  const submit = async (): Promise<void> => {
    setBusy(true); setError(undefined)
    monitorLog('imap_sign_in_started', { preset: typed ? 'other' : preset })
    try {
      await onSubmit({ ...(typed ? { imapHost, smtpHost } : { preset }), address, password, windowDays: days })
      monitorLog('imap_sign_in_done', { preset: typed ? 'other' : preset })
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
      <p className="local-setup__note">Aielia can read and move your mail. Sending and permanent deleting are switched off for this account until you turn them on in Settings.</p>
    </section>
  )
}
