import { t } from '../messages/email'
import { focusIsAdrift } from '../shared-ui/focus-keeper'
import { SpendCapField } from '../shared-ui/SpendCapField'
import { getKept, setKept, useKept } from './kept'
import { VoiceSettings } from './VoiceSettings'
import { REVIEW_WINDOWS, reviewWindowLabel, type ActivityLog, type DisconnectResult, type MailPermissions, type MailPrivacy, type ReviewWindow } from '@buildaharness/aielia'
import { ActivityFold } from '../shared-ui/ActivityFold'
import { DeleteAll } from '../shared-ui/DeleteAll'
import { DialogProvider } from '../shared-ui/dialogs'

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
  /** The record of the AI jobs run here, shown as plain text. */
  activity?: Pick<ActivityLog, 'read'>
  /** Changes when a job has ended or the record was deleted. */
  activityTick?: number
}

const JOB_LABEL: Record<string, string> = {
  get 'mail:triage'() { return t('jobCatchingUp') }, get 'mail:senders'() { return t('jobSortingSenders') }, get 'mail:filing'() { return t('jobSuggestingFolders') }, get 'mail:spam'() { return t('spamCheck') }, get 'mail:rules'() { return t('jobProposingRules') },
  get 'mail:chat'() { return t('jobChat') }, get 'mail:draft'() { return t('jobDrafting') }, get 'mail:voice'() { return t('jobLearningStyle') }, get 'mail:summarise'() { return t('jobSummarising') }, get 'mail:folders'() { return t('jobReadingFolders') },
}
const jobLabel = (kind: string): string => JOB_LABEL[kind] ?? t('jobOther')

const list = (s: string): string[] => s.split(',').map((x) => x.trim()).filter(Boolean)

/** Email settings: per-account read switch and exclusions, what Aielia may do alone, the spending cap, delete all data, disconnect an account. */
export function MailSettings(p: Props): React.JSX.Element {
  return <DialogProvider><SettingsBody {...p} /></DialogProvider>
}

function SettingsBody(p: Props): React.JSX.Element {
  // Kept outside the sheet: it may be closed while a disconnect or a delete is still running, and their outcome must still be there to read.
  const [revoke, setRevoke] = useKept<DisconnectResult | null>('settings', 'revoke', () => null)
  const [deleted, setDeleted] = useKept<boolean>('settings', 'deleted', () => false)
  const [failed, setFailed] = useKept<string | null>('settings', 'failed', () => null)
  const [busy] = useKept<boolean>('settings', 'busy', () => false)
  const done = (el: HTMLElement | null): void => { if (el && focusIsAdrift()) el.focus() }
  const once = async (what: string, run: () => Promise<void>): Promise<void> => {
    if (getKept('settings', 'busy', () => false)) return
    setKept('settings', 'busy', true, () => false)
    setFailed(null); setDeleted(false); setRevoke(null)
    try { await run() } catch (e) { setFailed(`${what}: ${e instanceof Error ? e.message : String(e)}`) } finally { setKept('settings', 'busy', false, () => false) }
  }
  return (
    <div className="email-settings">
      <h2>{t('emailSettings')}</h2>
      {p.accounts.map((a) => (
        <fieldset key={a.id} aria-label={t('account2', { address: a.address })}>
          <legend>{a.address}</legend>
          <label><input type="checkbox" checked={a.privacy.aieliaMayRead} onChange={(e) => p.onPrivacy(a.id, { ...a.privacy, aieliaMayRead: e.target.checked })} />{' '}{t('aieliaMayReadThisAccounts')}</label>
          {!a.privacy.aieliaMayRead && <p className="email-settings__note">{t('switchedOffNoTextOf')}</p>}
          {a.reviewWindow !== undefined && p.onReviewWindow && (
            <label>{t('mailToKeepInStep')}
              <select aria-label={t('reviewWindowFor', { address: a.address })} value={String(a.reviewWindow)} onChange={(e) => p.onReviewWindow?.(a.id, e.target.value === 'all' ? 'all' : (Number(e.target.value) as ReviewWindow))}>
                {REVIEW_WINDOWS.map((w) => <option key={String(w)} value={String(w)}>{reviewWindowLabel(w)}</option>)}
              </select>
              {a.windowStatus && <span className="email-settings__status" role="status"> {a.windowStatus}</span>}
            </label>
          )}
          {(a.reviewWindow === 365 || a.reviewWindow === 'all') && <p className="email-settings__note">{t('aLongWindowMeansMore')}</p>}
          <label>{t('neverReadTheseFoldersComma')}
            <input aria-label={t('excludedFoldersFor', { address: a.address })} defaultValue={a.privacy.excludedFolders.join(', ')} onBlur={(e) => p.onPrivacy(a.id, { ...a.privacy, excludedFolders: list(e.target.value) })} />
          </label>
          <label>{t('neverReadMailFromAddresses')}
            <input aria-label={t('excludedSendersFor', { address: a.address })} defaultValue={a.privacy.excludedSenders.join(', ')} onBlur={(e) => p.onPrivacy(a.id, { ...a.privacy, excludedSenders: list(e.target.value) })} />
          </label>
          <details className="voice-fold">
            <summary>{t('writingStyle')}</summary>
            <VoiceSettings accountId={a.id} />
          </details>
          <DeleteAll label={t('disconnect', { address: a.address })} question={t('removeTheSignInAnd', { address: a.address })} yes={t('disconnect2')} busy={busy}
            onDeleteAll={() => void once(t('couldNotDisconnect', { address: a.address }), async () => setRevoke(await p.onDisconnect(a.id)))} />
        </fieldset>
      ))}
      {revoke && (
        <div role="status" className="email-settings__revoke" tabIndex={-1} ref={done}>
          <p>{t('disconnectedTheTokenAndThe', { where: revoke.revoke.where })}</p>
          <p>{revoke.revoke.steps}</p>
          {revoke.revoke.url && <p><a href={revoke.revoke.url} target="_blank" rel="noreferrer noopener">{revoke.revoke.url}</a></p>}
        </div>
      )}
      <fieldset aria-label={t('aieliaAndSpending')}>
        <legend>{t('aieliaAndSpending')}</legend>
        {p.offerOrganise && <label><input type="checkbox" checked={p.permissions.organiseWithoutAsking} onChange={(e) => p.onPermissions({ ...p.permissions, organiseWithoutAsking: e.target.checked })} />{' '}{t('fileAndLabelMailWithout')}</label>}
        {p.offerFactsCheck && <label><input type="checkbox" checked={p.permissions.checkDraftFacts !== false} onChange={(e) => p.onPermissions({ ...p.permissions, checkDraftFacts: e.target.checked })} />{' '}{t('checkTheFactsOfReply')}</label>}
        <p className="email-settings__note">{t('sendingAMessageAlwaysNeeds')}</p>
        {p.spentUsd !== undefined && <p className="email-settings__note">{t('spentOnMailSoFar', { spentUsd: p.spentUsd.toFixed(2) })}</p>}
        <SpendCapField label={t('spendingCapInDollarsEmpty')} app="email" capUsd={p.permissions.spendCapUsd} onCap={(spendCapUsd) => {
          const { spendCapUsd: _drop, ...rest } = p.permissions
          p.onPermissions(spendCapUsd === undefined ? rest : { ...rest, spendCapUsd })
        }} />
      </fieldset>
      {p.activity && (
        <ActivityFold activity={p.activity} tick={p.activityTick} app="Email" label={jobLabel}
          hint={t('keptOnlyOnThisDevice')} />
      )}
      {failed && <p role="alert">{failed}</p>}
      <div className="email-settings__foot">
        <DeleteAll label={t('deleteAllData')} question={t('deleteEveryAccountsSignIn')} busy={busy}
          onDeleteAll={() => void once(t('notAllDeleted'), async () => { await p.onDeleteAll(); setDeleted(true) })} />
        {deleted && <p role="status" tabIndex={-1} ref={done}>{t('allEmailDataOnThis')}</p>}
      </div>
    </div>
  )
}
