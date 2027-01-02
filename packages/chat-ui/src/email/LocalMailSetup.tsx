import { t } from '../messages/email'
import { useCallback, useEffect, useState } from 'react'
import { recentInboxCounts, type LocalDiscovery, type LocalMailSource } from '@buildaharness/aielia'
import { monitorLog } from './monitor'
import './local-setup.css'

interface Props {
  source: LocalMailSource
  /** Names for the mail program's accounts. Asking for them uses Mail's automation (a permission prompt), so it is offered, never done by itself. */
  listAccountNames?: () => Promise<Array<{ id: string; name: string }>>
  /** Opens the right pane of System Settings (the desktop app does this; a test passes a spy). */
  openFullDiskAccessSettings?: () => void
  /** The app's name as macOS lists it in System Settings (default "Aielia"). */
  appName?: string
  /** Shows this app in Finder, to drag into the Full Disk Access list. */
  revealApp?: () => void
  /** Quits and starts the app again: macOS applies the permission only to a process that starts after it is granted. */
  restartApp?: () => void
  /** The accounts chosen, and a short label for each (its name if shown, and how much recent mail it has), for switching between them. */
  onUse: (accountIds: string[], labels: Record<string, string>) => void
  /** The sign-in route that always exists. */
  onSignIn: () => void
  onCancel: () => void
}

type Phase = { kind: 'checking' } | { kind: 'ready'; d: LocalDiscovery } | { kind: 'blocked'; reason: string; d?: LocalDiscovery }

const SENTENCE: Record<string, { title: string; body: string }> = {
  permission_denied: { title: 'Aielia needs permission to read Apple Mail\'s folder', body: 'macOS keeps Mail\'s files private. To let this app read them, switch on Full Disk Access for it. This permission is broad, so it is optional: you can sign in to an account instead.' },
  not_found: { title: 'No Apple Mail mail was found on this computer', body: 'Either Mail has not been set up here yet, or it keeps its mail somewhere Aielia does not look. You can sign in to an account instead.' },
  unsupported_layout: { title: 'This version of Apple Mail stores mail in a way Aielia does not know yet', body: 'Aielia checked and stopped rather than guess, so nothing was read. You can sign in to an account instead.' },
  unsupported_platform: { title: 'Reading Apple Mail works on a Mac', body: 'On this computer you can sign in to an account instead.' },
}
const FALLBACK = { title: 'Aielia could not read Apple Mail', body: 'Nothing was read. You can sign in to an account instead.' }

/**
 * First run on the desktop app: use the mail Apple Mail already has, with no second sign-in. Says what it found (by account and count, never message
 * text), what it will and will not do (read only, nothing leaves this computer to read it), and why a permission is needed when it is. A refused
 * permission, a missing store or an unknown layout each end at the sign-in route, so the screen is never a dead end.
 */
export function LocalMailSetup({ source, listAccountNames, openFullDiskAccessSettings, appName = 'Aielia', revealApp, restartApp, onUse, onSignIn, onCancel }: Props): React.JSX.Element {
  const [phase, setPhase] = useState<Phase>({ kind: 'checking' })
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [names, setNames] = useState<Map<string, string>>(new Map())
  const [namesError, setNamesError] = useState<string | undefined>()
  const [recent, setRecent] = useState<Map<string, number>>(new Map())

  const check = useCallback(async () => {
    setPhase({ kind: 'checking' })
    try {
      const d = await source.discover()
      monitorLog('local_discover', { available: d.available, reason: d.reason ?? null, layout: d.layout ?? null, accounts: d.accounts.length, messages: d.messageCount })
      if (d.available && d.accounts.length > 0) {
        // Which accounts have mail from the last 30 days: those are chosen by default, and listed first.
        const counts = await recentInboxCounts(source, 30).catch(() => new Map<string, number>())
        monitorLog('local_recent', { counts: [...counts.values()] })
        setRecent(counts)
        const active = d.accounts.filter((a) => (counts.get(a.id) ?? 0) > 0)
        setPicked(new Set((active.length ? active : d.accounts.slice(0, 1)).map((a) => a.id)))
        setPhase({ kind: 'ready', d })
      }
      else setPhase({ kind: 'blocked', reason: d.available ? 'not_found' : String(d.reason ?? 'other'), d })
    } catch (e) {
      monitorLog('local_discover_error', { error: e instanceof Error ? e.message : String(e) })
      setPhase({ kind: 'blocked', reason: e instanceof Error && 'code' in e ? String((e as { code: unknown }).code) : 'other' })
    }
  }, [source])
  useEffect(() => { void check() }, [check])

  const showNames = async (): Promise<void> => {
    if (!listAccountNames) return
    setNamesError(undefined)
    try { setNames(new Map((await listAccountNames()).map((a) => [a.id, a.name]))) } catch (e) { setNamesError(e instanceof Error ? e.message : String(e)) }
  }

  return (
    <section className="local-setup" aria-label={t('useTheMailOnThis')}>
      <h2>{t('useTheMailAlreadyOn')}</h2>
      {phase.kind === 'checking' && <p role="status">{t('lookingForAppleMail')}</p>}
      {phase.kind === 'ready' && (
        <>
          <p>{t('aieliaFoundTheseAccountsIn')}</p>
          <ul className="local-setup__accounts">
            {[...phase.d.accounts].sort((x, y) => (recent.get(y.id) ?? 0) - (recent.get(x.id) ?? 0)).map((a, i) => (
              <li key={`${a.scheme}:${a.id}`}>
                <label>
                  <input type="checkbox" checked={picked.has(a.id)} onChange={(e) => { const n = new Set(picked); if (e.target.checked) n.add(a.id); else n.delete(a.id); setPicked(n) }} />
                  {' '}{names.get(a.id) ?? (a.scheme === 'local' ? t('onThisComputer') : t('account', { number: i + 1 }))}
                  <span className="local-setup__count"> {(recent.get(a.id) ?? 0) > 0 ? t('newInTheLast30', { recent: recent.get(a.id)! }) : 'nothing in the last 30 days · '}{t('messagesInAll', { messages: a.messages.toLocaleString() })}</span>
                </label>
              </li>
            ))}
          </ul>
          {listAccountNames && names.size === 0 && <p><button type="button" onClick={() => void showNames()}>{t('showAccountNames')}</button> <span className="local-setup__note">{t('thisAsksMailForIts')}</span></p>}
          {namesError && <p role="alert">{t('couldNotGetTheNames', { namesError })}</p>}
          <p className="local-setup__note">{t('aieliaNeverReadsAnAccounts')}</p>
          <p>
            <button type="button" className="reply__primary" disabled={picked.size === 0} onClick={() => onUse([...picked], Object.fromEntries(phase.d.accounts.map((a, i) => [a.id, `${names.get(a.id) ?? (a.scheme === 'local' ? 'On this computer' : `Account ${i + 1}`)} · ${recent.get(a.id) ?? 0} recent`])))}>{t('useTheseAccounts')}</button>
            {' '}<button type="button" onClick={onSignIn}>{t('signInToAnAccount')}</button>
            {' '}<button type="button" onClick={onCancel}>{t('back')}</button>
          </p>
        </>
      )}
      {phase.kind === 'blocked' && (() => {
        const s = SENTENCE[phase.reason] ?? FALLBACK
        return (
          <div role="group" aria-label={s.title}>
            <h3>{s.title}</h3>
            <p>{s.body}</p>
            {phase.reason === 'permission_denied' && (
              <ol className="local-setup__steps">
                <li>{t('openSystemSettingsPrivacySecurity')}</li>
                <li>{t('switchOn')}{' '}<strong>{appName}</strong>{t('ifItIsNotIn')}</li>
                <li>{t('macosAppliesThePermissionOnly', { appName })}</li>
              </ol>
            )}
            <div className="local-setup__actions">
              {phase.reason === 'permission_denied' && openFullDiskAccessSettings && <button type="button" className="reply__primary" onClick={openFullDiskAccessSettings}>{t('openSystemSettings')}</button>}
              {phase.reason === 'permission_denied' && revealApp && <button type="button" onClick={revealApp}>{t('showInFinder', { appName })}</button>}
              {phase.reason === 'permission_denied' && restartApp && <button type="button" onClick={restartApp}>{t('restart', { appName })}</button>}
              {(phase.reason === 'permission_denied' || phase.reason === 'not_found') && <button type="button" onClick={() => void check()}>{t('checkAgain')}</button>}
            </div>
            <div className="local-setup__actions local-setup__actions--quiet">
              <button type="button" onClick={onSignIn}>{t('signInToAnAccount')}</button>
              <button type="button" onClick={onCancel}>{t('back')}</button>
            </div>
          </div>
        )
      })()}
    </section>
  )
}
