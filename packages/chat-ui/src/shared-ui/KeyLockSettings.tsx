import { useState } from 'react'
import { keyLock, MIN_PASSPHRASE } from './key-lock'
import './key-lock.css'

/** The optional passphrase for the keys saved in this browser: one line in the connection settings, which opens into two fields. */
export function KeyLockSettings({ onChange }: { onChange?: () => void }): React.JSX.Element | null {
  const [state, setState] = useState(() => keyLock.state())
  const [setting, setSetting] = useState(false)
  const [first, setFirst] = useState('')
  const [again, setAgain] = useState('')
  const [error, setError] = useState<string | undefined>()
  const [busy, setBusy] = useState(false)
  if (!keyLock.available()) return null

  const close = (): void => { setSetting(false); setFirst(''); setAgain(''); setError(undefined) }
  async function run(work: () => Promise<void>): Promise<void> {
    setBusy(true)
    try {
      await work()
      close()
      onChange?.()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
      setState(keyLock.state())
    }
  }
  const lock = (): void => {
    if (first.length < MIN_PASSPHRASE) setError(`Use at least ${MIN_PASSPHRASE} characters.`)
    else if (first !== again) setError('The two entries differ.')
    else void run(() => keyLock.enable(first))
  }
  // Not a <form>: this sits inside other settings, and Enter must lock the keys rather than submit them.
  const onEnter = (e: React.KeyboardEvent): void => { if (e.key === 'Enter') { e.preventDefault(); lock() } }

  if (state !== 'off') {
    return (
      <div className="keylock">
        <div className="keylock__row">
          <span className="keylock__muted">Saved keys are locked with your passphrase.</span>
          <button type="button" className="keylock__link" disabled={busy || state === 'locked'} onClick={() => void run(() => keyLock.disable())}>Remove passphrase</button>
        </div>
        {error && <p role="alert" className="keylock__error">{error}</p>}
      </div>
    )
  }
  if (!setting) {
    return <div className="keylock"><button type="button" className="keylock__link" onClick={() => setSetting(true)}>Lock saved keys with a passphrase…</button></div>
  }
  return (
    <div className="keylock" role="group" aria-label="Lock saved keys">
      <p className="keylock__muted">Every Aielia key saved in this browser is encrypted, and you are asked for the passphrase once in each browser tab. It stays open in that tab until you close it. A forgotten passphrase cannot be recovered: you would remove the keys and enter them again.</p>
      <label className="keylock__field">Passphrase<input aria-label="Passphrase" type="password" autoComplete="new-password" value={first} onChange={(e) => setFirst(e.target.value)} onKeyDown={onEnter} /></label>
      <label className="keylock__field">Repeat it<input aria-label="Repeat the passphrase" type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} onKeyDown={onEnter} /></label>
      {error && <p role="alert" className="keylock__error">{error}</p>}
      <div className="keylock__row">
        <button type="button" className="keylock__primary" disabled={busy || !first || !again} onClick={lock}>Lock keys</button>
        <button type="button" className="keylock__link" disabled={busy} onClick={close}>Cancel</button>
      </div>
    </div>
  )
}
