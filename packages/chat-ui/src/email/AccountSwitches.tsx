import { t } from '../messages/email'
import { useKept } from './kept'
import type { AccountPermissions } from '@buildaharness/aielia'

/**
 * What Aielia may change on one signed-in account (signing it out is on the Email settings screen). Moving is on by default; sending and permanent deletion are off until
 * the owner turns them on. The switches are enforced by `GuardedProvider` before anything reaches the server; this only sets them.
 */
export function AccountSwitches({ address, permissions, onChange }: {
  address: string
  permissions: AccountPermissions
  onChange: (next: AccountPermissions) => Promise<void>
}): React.JSX.Element {
  // Kept: the sheet may be closed before the save is refused.
  const [error, setError] = useKept<string | undefined>(`switch:${address}`, 'error', () => undefined)
  const run = (fn: () => Promise<void>): void => { setError(undefined); void fn().catch((e: unknown) => setError(e instanceof Error ? e.message : String(e))) }
  const row = (key: keyof AccountPermissions, label: string, note: string): React.JSX.Element => (
    <label>
      <input type="checkbox" checked={permissions[key]} onChange={(e) => run(() => onChange({ ...permissions, [key]: e.target.checked }))} /> {label}
      <span className="wb__muted"> {note}</span>
    </label>
  )
  return (
    <fieldset className="email-switches" aria-label={t('whatAieliaMayChangeIn', { address })}>
      <legend>{t('whatAieliaMayChangeIn', { address })}</legend>
      {row('move', 'Move mail', 'Only after you confirm. Replying, writing and sending need it too.')}
      {row('send', 'Send mail', 'Off unless you turn it on, and needs Move mail. Each message still asks for your approval.')}
      {row('delete', 'Delete mail for good', 'Off unless you turn it on. Deleting from this screen is not built yet.')}
      {error && <p role="alert">{t('couldNotSaveThat', { error })}</p>}
    </fieldset>
  )
}
