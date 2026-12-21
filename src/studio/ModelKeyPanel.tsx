// "Your model key": one place to say which provider you use and to give the Studio your key, before or while you look at an app. The key
// is held in memory for this tab only (never written to storage, never put in an address, gone when the tab closes) and is the one every
// screen that calls a model uses (Run, Build, Ask for a change, Suggest cases). The same directions Aielia gives for getting a key.
import { getProviderGuide, PROVIDER_GUIDES } from '@buildaharness/runtime/browser'
import { KeyEntry } from './KeyEntry'
import { ProviderGuide } from './ProviderGuide'
import { studioKey, useStudioKeyHeld, useStudioProvider } from './session-key'

export function ModelKeyPanel() {
  const [provider, setProvider] = useStudioProvider()
  const held = useStudioKeyHeld()
  return (
    <section className="run" aria-label="Provider and key">
      <p className="run-note">Some of what the Studio does asks a model (describing an app, suggesting cases, running a sample app). Pick the provider you use and paste your key. You can look around everything else without one.</p>
      <label>Provider{' '}
        <select value={provider} onChange={(e) => setProvider(e.target.value)}>
          {PROVIDER_GUIDES.map((p) => <option key={p.backend} value={p.backend}>{p.backend}</option>)}
        </select>
      </label>
      <p className="run-note">{getProviderGuide(provider).blurb}</p>
      <ProviderGuide backend={provider} />
      <KeyEntry backend={provider} held={held} onUse={(k) => studioKey.set(k)} onForget={() => studioKey.clear()} />
      <p className="run-note"><strong>The key is not stored.</strong> It stays in this tab until you close it, is sent to the provider you chose and nowhere else, and is not kept in this browser, in the address, or in a saved project.</p>
    </section>
  )
}
