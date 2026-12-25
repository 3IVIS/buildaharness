import { useRef, useState } from 'react'
import { focusIsAdrift } from '../shared-ui/focus-keeper'
import { getKept, setKept, useKept } from './kept'
import { VoiceSettings } from './VoiceSettings'
import { REVIEW_WINDOWS, reviewWindowLabel, type DisconnectResult, type MailPermissions, type MailPrivacy, type ReviewWindow } from '@buildaharness/aielia'

export interface SettingsAccount { id: string; address: string; provider: string; privacy: MailPrivacy; /** How far back Aielia syncs and reviews; absent when the host does not offer the choice. */ reviewWindow?: ReviewWindow; /** A short line next to the window choice: that the mailbox is reloading, or that it is done. Cleared by the host. */ windowStatus?: string }

interface Props {
  accounts: SettingsAccount[]
  permissions: MailPermissions
  onPrivacy: (accountId: string, next: MailPrivacy) => void
  onPermissions: (next: MailPermissions) => void
  onReviewWindow?: (accountId: string, next: ReviewWindow) => void
  onDisconnect: (accountId: string) => Promise<DisconnectResult>
  onDeleteAll: () => Promise<void>
  /** Offer "file and label without asking". Off unless the host has something that acts on it. */
  offerOrganise?: boolean
  /** Offer the facts check of reply drafts. */
  offerFactsCheck?: boolean
  /** What mail calls have cost so far, in dollars. */
  spentUsd?: number
}

const list = (s: string): string[] => s.split(',').map((x) => x.trim()).filter(Boolean)

/** Email settings: per-account read switch and exclusions, what Aielia may do alone, the spending cap, delete all data, disconnect an account. */
export function MailSettings(p: Props): React.JSX.Element {
  // Kept outside the sheet: it may be closed while a disconnect or a delete is still running, and their outcome must still be there to read.
  const [revoke, setRevoke] = useKept<DisconnectResult | null>('settings', 'revoke', () => null)
  const [confirm, setConfirm] = useState<'all' | string | null>(null)
  const [deleted, setDeleted] = useKept<boolean>('settings', 'deleted', () => false)
  const [failed, setFailed] = useKept<string | null>('settings', 'failed', () => null)
  const [busy] = useKept<boolean>('settings', 'busy', () => false)
  const [badCap, setBadCap] = useState(false)
  // "Keep" gives the keyboard back to the button that asked; a finished disconnect or delete hands it to what says so.
  const kept = useRef<string | null>(null)
  const keep = (what: string) => (): void => { kept.current = what; setConfirm(null) }
  const back = (what: string) => (el: HTMLElement | null): void => { if (el && kept.current === what) { kept.current = null; el.focus() } }
  const done = (el: HTMLElement | null): void => { if (el && focusIsAdrift()) el.focus() }
  const once = async (what: string, run: () => Promise<void>): Promise<void> => {
    if (getKept('settings', 'busy', () => false)) return
    setKept('settings', 'busy', true, () => false)
    setFailed(null); setDeleted(false); setRevoke(null)
    try { await run() } catch (e) { setFailed(`${what}: ${e instanceof Error ? e.message : String(e)}`) } finally { setKept('settings', 'busy', false, () => false); setConfirm(null) }
  }
  return (
    <div className="email-settings">
      <h2>Email settings</h2>
      {p.accounts.map((a) => (
        <fieldset key={a.id} aria-label={`Account ${a.address}`}>
          <legend>{a.address}</legend>
          <label><input type="checkbox" checked={a.privacy.aieliaMayRead} onChange={(e) => p.onPrivacy(a.id, { ...a.privacy, aieliaMayRead: e.target.checked })} /> Aielia may read this account&apos;s mail</label>
          {!a.privacy.aieliaMayRead && <p className="email-settings__note">Switched off: no text of this account is sent to the AI.</p>}
          {a.reviewWindow !== undefined && p.onReviewWindow && (
            <label>Mail to keep in step and review
              <select aria-label={`Review window for ${a.address}`} value={String(a.reviewWindow)} onChange={(e) => p.onReviewWindow?.(a.id, e.target.value === 'all' ? 'all' : (Number(e.target.value) as ReviewWindow))}>
                {REVIEW_WINDOWS.map((w) => <option key={String(w)} value={String(w)}>{reviewWindowLabel(w)}</option>)}
              </select>
              {a.windowStatus && <span className="email-settings__status" role="status"> {a.windowStatus}</span>}
            </label>
          )}
          {(a.reviewWindow === 365 || a.reviewWindow === 'all') && <p className="email-settings__note">A long window means more mail to download and review. Aielia shows an estimate before each catch-up.</p>}
          <label>Never read these folders (comma separated)
            <input aria-label={`Excluded folders for ${a.address}`} defaultValue={a.privacy.excludedFolders.join(', ')} onBlur={(e) => p.onPrivacy(a.id, { ...a.privacy, excludedFolders: list(e.target.value) })} />
          </label>
          <label>Never read mail from (addresses, or @domain)
            <input aria-label={`Excluded senders for ${a.address}`} defaultValue={a.privacy.excludedSenders.join(', ')} onBlur={(e) => p.onPrivacy(a.id, { ...a.privacy, excludedSenders: list(e.target.value) })} />
          </label>
          <details className="voice-fold">
            <summary>Writing style</summary>
            <VoiceSettings accountId={a.id} />
          </details>
          {confirm === a.id ? (
            <span role="alertdialog" aria-label="Confirm disconnect">
              Remove the sign-in and every stored message of {a.address} from this device?
              <button type="button" className="email-settings__danger" disabled={busy} onClick={() => void once(`${a.address} could not be disconnected`, async () => setRevoke(await p.onDisconnect(a.id)))}>Disconnect</button>
              <button type="button" autoFocus onClick={keep(a.id)}>Keep</button>
            </span>
          ) : <button ref={back(a.id)} type="button" className="email-settings__danger" onClick={() => setConfirm(a.id)}>Disconnect {a.address}</button>}
        </fieldset>
      ))}
      {revoke && (
        <div role="status" className="email-settings__revoke" tabIndex={-1} ref={done}>
          <p>Disconnected. The token and the stored mail are gone from this device. The permission you gave still exists at {revoke.revoke.where} until you remove it there.</p>
          <p>{revoke.revoke.steps}</p>
          {revoke.revoke.url && <p><a href={revoke.revoke.url} target="_blank" rel="noreferrer noopener">{revoke.revoke.url}</a></p>}
        </div>
      )}
      <fieldset aria-label="Aielia and spending">
        <legend>Aielia and spending</legend>
        {p.offerOrganise && <label><input type="checkbox" checked={p.permissions.organiseWithoutAsking} onChange={(e) => p.onPermissions({ ...p.permissions, organiseWithoutAsking: e.target.checked })} /> File and label mail without asking (each change is logged and can be undone)</label>}
        {p.offerFactsCheck && <label><input type="checkbox" checked={p.permissions.checkDraftFacts !== false} onChange={(e) => p.onPermissions({ ...p.permissions, checkDraftFacts: e.target.checked })} /> Check the facts of reply drafts against the thread (extra AI calls)</label>}
        <p className="email-settings__note">Sending a message always needs your approval.</p>
        {p.spentUsd !== undefined && <p className="email-settings__note">Spent on mail so far: ${p.spentUsd.toFixed(2)}</p>}
        <label>Spending cap in dollars (empty means none)
          <input key={p.permissions.spendCapUsd ?? 'none'} aria-label="Spending cap" inputMode="decimal" defaultValue={p.permissions.spendCapUsd ?? ''} onBlur={(e) => {
            const typed = e.target.value.trim()
            const n = Number(typed)
            // Only an empty field takes the cap off: a slip such as "1,50" must not.
            const bad = !!typed && !(Number.isFinite(n) && n > 0)
            setBadCap(bad)
            if (bad) return
            const { spendCapUsd: _drop, ...rest } = p.permissions
            p.onPermissions(typed ? { ...rest, spendCapUsd: n } : rest)
          }} />
        </label>
        {badCap && <p role="alert">That is not an amount, so the cap was not changed. Write it like 1.50, or leave it empty for none.</p>}
      </fieldset>
      {failed && <p role="alert">{failed}</p>}
      <div className="email-settings__foot">
        {confirm === 'all' ? (
          <span role="alertdialog" aria-label="Confirm delete all data">
            Delete every account&apos;s sign-in, stored mail, settings and spend totals from this device?
            <button type="button" className="email-settings__danger" disabled={busy} onClick={() => void once('Not everything could be deleted', async () => { await p.onDeleteAll(); setDeleted(true) })}>Delete everything</button>
            <button type="button" autoFocus onClick={keep('all')}>Keep</button>
          </span>
        ) : <button ref={back('all')} type="button" className="email-settings__danger" onClick={() => setConfirm('all')}>Delete all data</button>}
        {deleted && <p role="status" tabIndex={-1} ref={done}>All Email data on this device was deleted.</p>}
      </div>
    </div>
  )
}
