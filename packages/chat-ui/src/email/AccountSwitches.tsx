import { useState } from 'react'
import type { AccountPermissions } from '@buildaharness/aielia'

/**
 * What Aielia may change on one signed-in account, and signing it out. Moving is on by default; sending and permanent deletion are off until
 * the owner turns them on. The switches are enforced by `GuardedProvider` before anything reaches the server; this only sets them.
 */
export function AccountSwitches({ address, permissions, onChange, onDisconnect }: {
  address: string
  permissions: AccountPermissions
  onChange: (next: AccountPermissions) => Promise<void>
  onDisconnect: () => Promise<void>
}): React.JSX.Element {
  const [confirm, setConfirm] = useState(false)
  const [error, setError] = useState<string | undefined>()
  const run = (fn: () => Promise<void>): void => { setError(undefined); void fn().catch((e: unknown) => setError(e instanceof Error ? e.message : String(e))) }
  const row = (key: keyof AccountPermissions, label: string, note: string): React.JSX.Element => (
    <label>
      <input type="checkbox" checked={permissions[key]} onChange={(e) => run(() => onChange({ ...permissions, [key]: e.target.checked }))} /> {label}
      <span className="wb__muted"> {note}</span>
    </label>
  )
  return (
    <fieldset className="email-switches" aria-label={`What Aielia may change in ${address}`}>
      <legend>What Aielia may change in {address}</legend>
      {row('move', 'Move mail', 'Only after you confirm.')}
      {row('send', 'Send mail', 'Off unless you turn it on. Sending from this screen is not built yet.')}
      {row('delete', 'Delete mail for good', 'Off unless you turn it on. Deleting from this screen is not built yet.')}
      {confirm ? (
        <span role="alertdialog" aria-label="Confirm disconnect">
          Remove the password and this account from this computer?{' '}
          <button type="button" onClick={() => run(onDisconnect)}>Disconnect</button>
          <button type="button" onClick={() => setConfirm(false)}>Keep</button>
        </span>
      ) : <button type="button" className="wb__link" onClick={() => setConfirm(true)}>Disconnect this account</button>}
      {error && <p role="alert">Could not save that: {error}</p>}
    </fieldset>
  )
}
