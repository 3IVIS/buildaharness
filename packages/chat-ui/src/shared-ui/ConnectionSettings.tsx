import { useState } from 'react'
import { useDraft } from './drafts'
import { SETUP_GUIDES } from '@buildaharness/aielia'
import { useDialogs } from './dialogs'
import { Hint } from './Hint'
import { KeyLockSettings } from './KeyLockSettings'
import { OpenRouterConnect } from './OpenRouterConnect'
import type { Connection } from './connection'

interface Props {
  value: Connection
  onSave: (c: Connection) => void
  /** Absent on the first visit, when there is nothing to forget. */
  onForget?: () => void
  /** The optional page-reading and search fields. Left out on the first visit, which asks only how to reach a model; they are in Settings. */
  showWeb?: boolean
}

/** The few things this page needs to reach a model and the web. Stored in this browser only, apart from the Chat page's settings. */
export function ConnectionSettings({ value, onSave, onForget, showWeb = true }: Props): React.JSX.Element {
  const dialogs = useDialogs()
  // Typed keys survive the panel being left, in memory only (they are secrets). A connection saved meanwhile replaces them.
  const kept = useDraft<Connection>(showWeb ? 'connection' : 'connection:basic', value, { memoryOnly: true })
  const draft = kept.stale ? value : kept.value
  const set = (patch: Partial<Connection>): void => kept.set({ ...draft, ...patch })
  const [failed, setFailed] = useState<string | undefined>()
  const save = (): void => {
    setFailed(undefined)
    try {
      onSave(draft)
    } catch (e) {
      setFailed(e instanceof Error ? e.message : String(e))
    }
  }
  const dirty = JSON.stringify(draft) !== JSON.stringify(value)
  // Leaving for OpenRouter drops what is typed in this form; only the provider and key are replaced anyway.
  const otherEdits = (['modelUrl', 'pagesUrl', 'pagesToken', 'searchKey', 'githubToken'] as const).some((f) => (draft[f] ?? '') !== (value[f] ?? ''))
  return (
    <fieldset className="write__form write__connection">
      <legend className="write__panehead">Connection<Hint text="Kept in this browser only, separate from the Chat page. Aielia has no account of its own." /></legend>
      <OpenRouterConnect blocked={otherEdits ? 'Save your other changes here first, so they are not lost.' : undefined} />
      <label>Provider
        <select aria-label="Provider" value={draft.provider} onChange={(e) => set({ provider: e.target.value as Connection['provider'] })}>
          <option value="openrouter">OpenRouter (recommended)</option>
          <option value="anthropic">Anthropic</option>
          <option value="openai">OpenAI</option>
          <option value="deepseek">DeepSeek</option>
          <option value="proxy">A proxy I run (self-hosted)</option>
        </select>
      </label>
      {draft.provider === 'openrouter' && (
        <p className="write__muted">Need an OpenRouter key? <a href={SETUP_GUIDES.openrouter.url} target="_blank" rel="noreferrer">Step-by-step guide, with a spending limit</a></p>
      )}
      {draft.provider === 'proxy' ? (
        <>
          <label>Model proxy<Hint text="Model calls go to a proxy you run, for example one on this computer. Your key, or your Claude login, stays on that machine and never reaches this page." />
            <input aria-label="Model proxy address" inputMode="url" placeholder="http://localhost:8787" value={draft.modelUrl ?? ''} onChange={(e) => set({ modelUrl: e.target.value })} />
          </label>
          <label>Token
            <input aria-label="API key" type="password" autoComplete="off" value={draft.apiKey} onChange={(e) => set({ apiKey: e.target.value })} />
          </label>
        </>
      ) : (
        <label>API key
          <input aria-label="API key" type="password" autoComplete="off" value={draft.apiKey} onChange={(e) => set({ apiKey: e.target.value })} />
        </label>
      )}
      {showWeb && <details className="write__allsrc" open={Boolean(draft.pagesUrl || draft.searchKey || draft.githubToken)}>
        <summary>Web pages and sources (optional)</summary>
        <label>Page proxy<Hint text="Browsers cannot read most web pages directly, so this page uses the Aielia proxy unless you give your own address. If none works, links stay links and you paste the passage." />
          <input aria-label="Proxy address" inputMode="url" placeholder="https://" value={draft.pagesUrl ?? ''} onChange={(e) => set({ pagesUrl: e.target.value })} />
        </label>
        <label>Page proxy token
          <input aria-label="Proxy access token" type="password" autoComplete="off" value={draft.pagesToken ?? ''} onChange={(e) => set({ pagesToken: e.target.value })} />
        </label>
        <label>GitHub token<Hint text="Only needed to read a private repository, or to avoid GitHub's request limit. Sent only to GitHub." />
          <input aria-label="GitHub token" type="password" autoComplete="off" value={draft.githubToken ?? ''} onChange={(e) => set({ githubToken: e.target.value })} />
        </label>
        <label>Search key<Hint text="A Brave Search key, used to look for sources for a claim. Kept only in this browser." />
          <input aria-label="Search key" type="password" autoComplete="off" value={draft.searchKey ?? ''} onChange={(e) => set({ searchKey: e.target.value })} />
        </label>
        <p className="write__muted">Need a Brave Search key? <a href={SETUP_GUIDES.braveSearch.url} target="_blank" rel="noreferrer">Step-by-step guide, with a monthly spending limit</a></p>
      </details>}
      <div className="write__rowacts">
        <button type="button" className="write__primary" disabled={!dirty || (draft.provider === 'proxy' ? !draft.modelUrl?.trim() : !draft.apiKey.trim())} onClick={save}>Save connection</button>
        {onForget && <button type="button" className="write__link" onClick={() => { void dialogs.confirm('Forget the key and the other connection settings from this browser? Everything else you made here stays.', { yes: 'Forget' }).then((ok) => { if (ok) onForget() }) }}>Forget these</button>}
      </div>
      {failed && <p role="alert">{failed}</p>}
      {/* The desktop app keeps its keys in the OS keychain, so it never shows these fields. */}
      <KeyLockSettings />
    </fieldset>
  )
}
