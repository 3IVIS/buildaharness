/**
 * Entering a model key, as one step, the same on every screen that needs one (Run, Build, Suggest cases). Before a key is held:
 * a field and one button, and Enter does the same as the button. After: one line that says it is held for this tab, and one button
 * to forget it. The key itself is never shown again and is handed to the caller, which keeps it in memory for the tab only.
 */
import { useState } from 'react'

export function KeyEntry({ held, onUse, onForget }: { held: boolean; onUse: (key: string) => void | Promise<void>; onForget: () => void | Promise<void> }) {
  const [key, setKey] = useState('')
  const use = (): void => {
    if (!key) return
    const k = key
    setKey('')
    void onUse(k)
  }
  if (held) {
    return (
      <p className="key-entry key-entry--held">
        <span role="status">A key is held for this tab.</span>{' '}
        <button type="button" className="btn btn--secondary" onClick={() => void onForget()}>Forget the key</button>
      </p>
    )
  }
  return (
    <div className="key-entry">
      <label>
        Key{' '}
        <input type="password" autoComplete="off" value={key} placeholder="your API key" onChange={(e) => setKey(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); use() } }} />
      </label>{' '}
      <button type="button" className="btn" disabled={!key} onClick={use}>Use for this tab</button>
    </div>
  )
}
