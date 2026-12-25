import { useEffect, useState } from 'react'
import { editedSecret, selectStored } from '../stored-secret'
import { CLI_DEFAULT_LABEL, activityReport, summarizeActivity, type ActivityLog, type WritePermissions } from '@buildaharness/aielia'
import { ModelPicker } from '../shared-ui/ModelPicker'
import { ConnectionSettings } from '../shared-ui/ConnectionSettings'
import { Hint } from '../components/Hint'
import { ProxyNotice } from '../shared-ui/ProxyNotice'
import { SpendCapField } from '../shared-ui/SpendCapField'
import type { Connection } from '../shared-ui/connection'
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
  const [report, setReport] = useState<string | undefined>(undefined)
  useEffect(() => {
    let live = true
    void activity?.read().then((r) => { if (live) setReport(activityReport(summarizeActivity(r))) }, () => undefined)
    return () => { live = false }
  }, [activity, activityTick])
  if (!perms) return <p className="write__muted">Loading…</p>
  const save = (next: Partial<WritePermissions>): Promise<void> => onSave({ ...perms, ...next })
  return (
    <div className="write__form">
      <h2 className="write__panehead">Settings<Hint text="Aielia only changes your text through suggestions you accept. These are the other things it may do on its own." /></h2>
      {connection && <ConnectionSettings value={connection.value} onSave={connection.onSave} onForget={connection.onForget} />}
      {github && (
        <label>GitHub token<Hint text="Only needed to read a private repository, or to avoid GitHub's request limit. Sent only to GitHub." />
          <input aria-label="GitHub token" type="password" autoComplete="off" value={ghToken} onFocus={selectStored} onChange={(e) => setGhToken(editedSecret(ghToken, e.target.value))} onBlur={() => { if (ghToken.trim() !== (github.token ?? '')) void github.onSave(ghToken.trim() || undefined) }} />
        </label>
      )}
      <label><input type="checkbox" checked={perms.captureChat} onChange={(e) => void save({ captureChat: e.target.checked })} /> Remember what I say in chat<Hint text="Reviewer comments, decisions and corrections you mention are kept with the article." /></label>
      <label><input type="checkbox" checked={perms.recheckBeforePublish} onChange={(e) => void save({ recheckBeforePublish: e.target.checked })} /> {showPublish ? 'Reread web sources when I export or publish' : 'Reread web sources when I export'}<Hint text="Reads your web sources again and tells you which changed. It costs a model call only for a page that changed, and never holds back the file." /></label>
      <label><input type="checkbox" checked={perms.autoCheck} onChange={(e) => void save({ autoCheck: e.target.checked })} /> Check by itself when I stop typing<Hint text="Looks for claims and checks what an edit affects after each pause. Uses your key." /></label>
      <label>Model for automatic checks
        <ModelPicker label="Model for the automatic checks" value={autoModel} suggestions={suggestions} onChange={onAutoModel} placeholder={CLI_DEFAULT_LABEL} />
      </label>
      {activity && report !== undefined && (
        <details className="write__activity">
          <summary>How you have used Write<Hint text="Kept only on this device: the kind of each job, how it ended, how long it took and what it cost. Never your words or article names. Nothing is sent anywhere." /></summary>
          <pre aria-label="Your use of Write">{report}</pre>
          <button type="button" className="write__link" onClick={() => void navigator.clipboard?.writeText(report).catch(() => undefined)}>Copy</button>
        </details>
      )}
      {autoModel === chatModel && <p className="write__warn">Same model as the chat<Hint text="A different, smaller model gives you a second opinion and costs less." /></p>}
      <SpendCapField label={<>Spending cap, US$<Hint text="Stops using your key after this much. Leave blank for no limit." /></>} app="write" ready={!!perms} capUsd={perms.spendCapUsd} onCap={(spendCapUsd) => save({ spendCapUsd })} />
      <ProxyNotice bare />
      {onDeleteAll && (
        <div className="write__danger">
          <DeleteAll label="Delete all my data" question="Delete everything stored in this page? Every article with its versions, comments and sources, the chat, your settings, the keys and tokens saved for Write and the spending record are removed. This cannot be undone. Export an article first if you want to keep it." busy={busy} onDeleteAll={onDeleteAll} />
          <p className="write__muted">Removes every article with its versions, comments and sources, the chat, your settings, {connection ? 'the keys and tokens saved for Write' : 'the GitHub token'} and the spending record from this {hostName}.{connection ? '' : ' The app’s own AI key stays.'}</p>
        </div>
      )}
    </div>
  )
}
