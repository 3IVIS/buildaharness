import { t } from '../messages/write'
import { useState } from 'react'
import { editedSecret, selectStored } from '../stored-secret'
import { CLI_DEFAULT_LABEL, type ActivityLog, type WritePermissions } from '@buildaharness/aielia'
import { ModelPicker } from '../shared-ui/ModelPicker'
import { ConnectionSettings } from '../shared-ui/ConnectionSettings'
import { Hint } from '../shared-ui/Hint'
import { ProxyNotice } from '../shared-ui/ProxyNotice'
import { SpendCapField } from '../shared-ui/SpendCapField'
import type { Connection } from '../shared-ui/connection'
import { ActivityFold } from '../shared-ui/ActivityFold'
import { DeleteAll } from '../shared-ui/DeleteAll'

interface Props {
  perms: WritePermissions | undefined
  autoModel: string
  chatModel: string
  suggestions: string[]
  onAutoModel: (model: string) => void
  onSave: (p: WritePermissions) => Promise<void>
  /** The connection to the model and the web, when this page owns it. */
  connection?: { value: Connection; onSave: (c: Connection) => void; onForget: () => void }
  /** A GitHub token field, for a host where Write keeps the token itself (there is no connection screen to hold it). */
  /** Where the spending is counted: 'browser' (default) or 'app'. */
  hostName?: 'browser' | 'app'
  github?: { token: string | undefined; onSave: (token: string | undefined) => Promise<void> }
  /** Deletes everything the writer has stored here; the button asks first. */
  onDeleteAll?: () => void
  busy?: boolean
  /** How Write has been used here, shown as plain text; nothing in it leaves the device unless the writer copies it. */
  activity?: ActivityLog
  /** Changes when a job has ended, so the shown figures follow. */
  activityTick?: number
  /** Whether the page has a Publish button (it changes what the reread setting says). */
  showPublish?: boolean
}

export function SettingsPane({ perms, autoModel, chatModel, suggestions, onAutoModel, onSave, connection, github, hostName = 'browser', onDeleteAll, busy, activity, activityTick, showPublish = false }: Props): React.JSX.Element {
  const [ghToken, setGhToken] = useState<string>(github?.token ?? '')
  if (!perms) return <p className="write__muted">{t('loading')}</p>
  const save = (next: Partial<WritePermissions>): Promise<void> => onSave({ ...perms, ...next })
  return (
    <div className="write__form">
      <h2 className="write__panehead">{t('settings')}<Hint text={t('aieliaOnlyChangesYourText')} /></h2>
      {connection && <ConnectionSettings value={connection.value} onSave={connection.onSave} onForget={connection.onForget} />}
      {github && (
        <label>{t('githubToken')}<Hint text={t('onlyNeededToReadA')} />
          <input aria-label={t('githubToken')} type="password" autoComplete="off" value={ghToken} onFocus={selectStored} onChange={(e) => setGhToken(editedSecret(ghToken, e.target.value))} onBlur={() => { if (ghToken.trim() !== (github.token ?? '')) void github.onSave(ghToken.trim() || undefined) }} />
        </label>
      )}
      <label><input type="checkbox" checked={perms.captureChat} onChange={(e) => void save({ captureChat: e.target.checked })} />{' '}{t('rememberWhatISayIn')}<Hint text={t('reviewerCommentsDecisionsAndCorrections')} /></label>
      <label><input type="checkbox" checked={perms.recheckBeforePublish} onChange={(e) => void save({ recheckBeforePublish: e.target.checked })} /> {showPublish ? t('rereadWebSourcesWhenI') : t('rereadWebSourcesWhenI2')}<Hint text={t('readsYourWebSourcesAgain')} /></label>
      <label><input type="checkbox" checked={perms.autoCheck} onChange={(e) => void save({ autoCheck: e.target.checked })} />{' '}{t('checkByItselfWhenI')}<Hint text={t('looksForClaimsAndChecks')} /></label>
      <label>{t('modelForAutomaticChecks')}
        <ModelPicker label={t('modelForTheAutomaticChecks')} value={autoModel} suggestions={suggestions} onChange={onAutoModel} placeholder={CLI_DEFAULT_LABEL} />
      </label>
      {activity && (
        <ActivityFold activity={activity} tick={activityTick} app="Write"
          hint={t('keptOnlyOnThisDevice')} />
      )}
      {autoModel === chatModel && <p className="write__warn">{t('sameModelAsTheChat')}<Hint text={t('aDifferentSmallerModelGives')} /></p>}
      <SpendCapField label={<>{t('spendingCapUs')}<Hint text={t('stopsUsingYourKeyAfter')} /></>} app="write" ready={!!perms} capUsd={perms.spendCapUsd} onCap={(spendCapUsd) => save({ spendCapUsd })} />
      <ProxyNotice bare />
      {onDeleteAll && (
        <div className="write__danger">
          <DeleteAll label={t('deleteAllMyData')} question={t('deleteEverythingStoredInThis')} busy={busy} onDeleteAll={onDeleteAll} />
          <p className="write__muted">{t('removesEveryArticleWithIts')}{' '}{connection ? t('keysForWrite') : t('theGithubToken')}{' '}{t('andTheSpendingRecordFrom', { hostName })}{connection ? '' : t('theAppsOwnAiKey')}</p>
        </div>
      )}
    </div>
  )
}
