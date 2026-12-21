/**
 * Entering a model key, as one step, the same on every screen that needs one (Run, Build, Suggest cases). Before a key is held:
 * a field and one button, and Enter does the same as the button. After: one line that says it is held for this tab, and one button
 * to forget it. The key itself is never shown again and is handed to the caller, which keeps it in memory for the tab only.
 */
import { useState } from 'react'
import { checkProviderKey, cleanApiKey, keyedBackend, testProviderKey } from '@buildaharness/runtime/browser'

export function KeyEntry({ held, onUse, onForget, backend }: { held: boolean; onUse: (key: string) => void | Promise<void>; onForget: () => void | Promise<void>; /** The provider the key is for: a key that plainly belongs to another provider (or is not a key) is refused with a plain sentence. */ backend?: string }) {
  const [key, setKey] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const [tested, setTested] = useState<string | null>(null)
  const use = (): void => {
    if (!key) return
    const k = cleanApiKey(key)
    const known = backend ? keyedBackend(backend) : undefined
    const wrong = known ? checkProviderKey(known, k) : null
    if (wrong) return setProblem(wrong)
    setProblem(null)
    setKey('')
    void onUse(k)
  }
  /** Asks the provider chosen (and only it) a free, read-only question to see whether the key is accepted. Nothing is kept. */
  const test = (): void => {
    const known = backend ? keyedBackend(backend) : undefined
    const k = cleanApiKey(key)
    const wrong = known ? checkProviderKey(known, k) : null
    if (wrong) return setProblem(wrong)
    if (!known) return
    setProblem(null)
    setTested('Testing…')
    void testProviderKey(known, k).then((r) => setTested(r.status === 'valid' ? 'The provider accepts this key.' : r.message))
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
        <input type="password" autoComplete="off" value={key} placeholder="your API key" onChange={(e) => { setKey(e.target.value); setProblem(null); setTested(null) }} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); use() } }} />
      </label>{' '}
      <button type="button" className="btn" disabled={!key} onClick={use}>Use for this tab</button>{' '}
      {backend && keyedBackend(backend) && <button type="button" className="btn btn--secondary" disabled={!key} onClick={test}>Test the key</button>}
      {tested && <p role="status">{tested}</p>}
      {problem && <p role="alert" className="run-bad">{problem}</p>}
    </div>
  )
}
