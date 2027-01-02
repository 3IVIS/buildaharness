import { t } from '../messages/email'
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
    <section className="local-setup" aria-label={t('signInWithAnApp')}>
      <h2>{t('signInWithAnApp')}</h2>
      <p className="local-setup__note">{t('mostProvidersNeedAnApp')}</p>
      {loadSuggestions && (
        <div className="connect-group">
          <p><button type="button" onClick={() => void askMail()} disabled={busy}>{t('fillInFromAnAccount')}</button></p>
          <p className="local-setup__note">{t('takesTheAddressAndServer')}</p>
          {suggestError && <p role="alert">{t('couldNotAskMail', { suggestError })}</p>}
          {suggestions && (
            <ul className="connect-list" aria-label={t('accountsInAppleMail')}>
              {suggestions.length === 0 && <li className="connect-row"><p className="connect-row__detail">{t('mailHasNoAccounts')}</p></li>}
              {suggestions.map((g) => (
                <li key={g.accountId} className={`connect-row${g.supported ? '' : ' is-disabled'}`}>
                  <div className="connect-row__text">
                    <button type="button" className="connect-row__title" disabled={!g.supported} onClick={() => fill(g)}>{g.label}{g.address && g.address !== g.label ? ` (${g.address})` : ''}</button>
                    <p className="connect-row__detail">{g.supported ? t('server', { imapHost: g.imapHost }) : g.reason}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <form onSubmit={(e) => { e.preventDefault(); void submit() }} className="local-setup__form">
        <label>{t('mailProvider')}{' '}
          <select value={preset} onChange={(e) => setPreset(e.target.value)} disabled={busy}>
            {IMAP_PRESETS.map((p) => <option key={p.id} value={p.id}>{p.label}{p.status === 'untested' ? ' (not yet tried)' : ''}</option>)}
            <option value={OTHER}>{t('anotherServer')}</option>
          </select>
        </label>
        {typed && (
          <>
            <label>{t('incomingServerImap')}{' '}<input value={imapHost} onChange={(e) => setImapHost(e.target.value)} placeholder="imap.example.com" disabled={busy} autoCapitalize="off" spellCheck={false} /></label>
            <label>{t('outgoingServerSmtp')}{' '}<input value={smtpHost} onChange={(e) => setSmtpHost(e.target.value)} placeholder="smtp.example.com (optional)" disabled={busy} autoCapitalize="off" spellCheck={false} /></label>
            <p className="local-setup__note">{t('onlyServersThatUseThe')}</p>
          </>
        )}
        <label>{t('emailAddress')}{' '}<input type="email" value={address} onChange={(e) => setAddress(e.target.value)} autoComplete="username" disabled={busy} /></label>
        {user && <label>{t('userName')}{' '}<input value={user} onChange={(e) => setUser(e.target.value)} disabled={busy} autoCapitalize="off" spellCheck={false} /></label>}
        <label>{t('appPassword')}{' '}<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="off" disabled={busy} /></label>
        <label>{t('readTheLast')}{' '}
          <select value={days} onChange={(e) => setDays(Number(e.target.value) as 7 | 30 | 90 | 365)} disabled={busy}>
            <option value={7}>{t('n7Days')}</option><option value={30}>{t('n30Days')}</option><option value={90}>{t('n90Days')}</option><option value={365}>{t('year')}</option>
          </select>
        </label>
        {error && <p role="alert">{error}</p>}
        {busy && <p role="status">{t('signingInAndReadingYour')}</p>}
        <p>
          <button type="submit" className="reply__primary" disabled={busy || !address || !password}>{t('testAndConnect')}</button>
          {' '}<button type="button" onClick={onCancel} disabled={busy}>{t('back')}</button>
        </p>
      </form>
      <p className="local-setup__note">{t('onlyMailFromThePeriod')}</p>
      <p className="local-setup__note">{t('noneOfThisAccountsText')}</p>
      <p className="local-setup__note">{t('aieliaCanShowAndMove')}</p>
    </section>
  )
}
