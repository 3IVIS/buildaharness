import { useEffect, useState } from 'react'
import { keyLock } from './key-lock'
import './key-lock.css'

/**
 * Stands before a page when its saved keys are locked: the page is not built until they are opened, or removed. There is always a way in
 * without the passphrase ("Forget the keys"), which drops the keys and nothing else.
 * A tab that has already opened them is not asked again.
 */
export function KeyLockGate({ children }: { children: React.ReactNode }): React.JSX.Element | null {
  const [gate, setGate] = useState<'open' | 'trying' | 'ask'>(() => (keyLock.state() === 'locked' ? 'trying' : 'open'))
  useEffect(() => {
    if (gate !== 'trying') return
    void keyLock.resume().catch(() => false).then((opened) => setGate(opened ? 'open' : 'ask'))
  }, [gate])
  if (gate === 'open') return <>{children}</>
  return gate === 'ask' ? <Unlock onOpen={() => setGate('open')} /> : null
}

function Unlock({ onOpen }: { onOpen: () => void }): React.JSX.Element {
  const [passphrase, setPassphrase] = useState('')
  const [forgetting, setForgetting] = useState(false)
  const [busy, setBusy] = useState(false)
  const can = keyLock.available()
  const [error, setError] = useState<string | undefined>(can ? undefined : 'This page cannot decrypt here. Open it over https, or remove the keys.')

  async function unlock(): Promise<void> {
    setBusy(true)
    setError(undefined)
    try {
      if (await keyLock.unlock(passphrase)) onOpen()
      else setError('That passphrase does not open the keys.')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <main className="keylock-screen">
      <div className="keylock-screen__card">
        <h1>Your keys are locked</h1>
        <form className="keylock" onSubmit={(e) => { e.preventDefault(); void unlock() }}>
          <label className="keylock__field">Passphrase<input aria-label="Passphrase" type="password" autoComplete="current-password" autoFocus disabled={!can} value={passphrase} onChange={(e) => setPassphrase(e.target.value)} /></label>
          {error && <p role="alert" className="keylock__error">{error}</p>}
          <div className="keylock__row">
            <button type="submit" className="keylock__primary" disabled={!can || busy || !passphrase}>{busy ? 'Unlocking…' : 'Unlock'}</button>
            {!forgetting && <button type="button" className="keylock__link" onClick={() => setForgetting(true)}>Forgot it? Forget the keys</button>}
          </div>
        </form>
        {forgetting && (
          <div className="keylock" role="group" aria-label="Forget the keys">
            <p>This removes the saved keys and the passphrase from this browser. Your articles, plans, chats and other settings stay; you enter a key again to use a model.</p>
            <div className="keylock__row">
              <button type="button" className="keylock__primary" onClick={() => { keyLock.forget(); onOpen() }}>Forget the keys</button>
              <button type="button" className="keylock__link" onClick={() => setForgetting(false)}>Keep them</button>
            </div>
          </div>
        )}
      </div>
    </main>
  )
}
