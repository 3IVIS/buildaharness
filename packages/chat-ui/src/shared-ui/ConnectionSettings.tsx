import { t } from '../messages/connection'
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
      <legend className="write__panehead">{t('connection')}<Hint text={t('connectionHint')} /></legend>
      <OpenRouterConnect blocked={otherEdits ? t('saveFirst') : undefined} />
      <label>{t('provider')}
        <select aria-label={t('provider')} value={draft.provider} onChange={(e) => set({ provider: e.target.value as Connection['provider'] })}>
          <option value="openrouter">{t('routerRecommended')}</option>
          <option value="anthropic">Anthropic</option>
          <option value="openai">OpenAI</option>
          <option value="deepseek">DeepSeek</option>
          <option value="proxy">{t('ownProxy')}</option>
        </select>
      </label>
      {draft.provider === 'openrouter' && (
        <p className="write__muted">{t('needRouterKey')} <a href={SETUP_GUIDES.openrouter.url} target="_blank" rel="noreferrer">{t('routerGuide')}</a></p>
      )}
      {draft.provider === 'proxy' ? (
        <>
          <label>{t('modelProxy')}<Hint text={t('modelProxyHint')} />
            <input aria-label={t('modelProxyAria')} inputMode="url" placeholder="http://localhost:8787" value={draft.modelUrl ?? ''} onChange={(e) => set({ modelUrl: e.target.value })} />
          </label>
          <label>{t('token')}
            <input aria-label={t('apiKey')} type="password" autoComplete="off" value={draft.apiKey} onChange={(e) => set({ apiKey: e.target.value })} />
          </label>
        </>
      ) : (
        <label>{t('apiKey')}
          <input aria-label={t('apiKey')} type="password" autoComplete="off" value={draft.apiKey} onChange={(e) => set({ apiKey: e.target.value })} />
        </label>
      )}
      {showWeb && <details className="write__allsrc" open={Boolean(draft.pagesUrl || draft.searchKey || draft.githubToken)}>
        <summary>{t('webSection')}</summary>
        <label>{t('pageProxy')}<Hint text={t('pageProxyHint')} />
          <input aria-label={t('proxyAddress')} inputMode="url" placeholder="https://" value={draft.pagesUrl ?? ''} onChange={(e) => set({ pagesUrl: e.target.value })} />
        </label>
        <label>{t('pageToken')}
          <input aria-label={t('proxyToken')} type="password" autoComplete="off" value={draft.pagesToken ?? ''} onChange={(e) => set({ pagesToken: e.target.value })} />
        </label>
        <label>{t('githubToken')}<Hint text={t('githubHint')} />
          <input aria-label={t('githubToken')} type="password" autoComplete="off" value={draft.githubToken ?? ''} onChange={(e) => set({ githubToken: e.target.value })} />
        </label>
        <label>{t('searchKey')}<Hint text={t('searchHint')} />
          <input aria-label={t('searchKey')} type="password" autoComplete="off" value={draft.searchKey ?? ''} onChange={(e) => set({ searchKey: e.target.value })} />
        </label>
        <p className="write__muted">{t('needBrave')} <a href={SETUP_GUIDES.braveSearch.url} target="_blank" rel="noreferrer">{t('braveGuide')}</a></p>
      </details>}
      <div className="write__rowacts">
        <button type="button" className="write__primary" disabled={!dirty || (draft.provider === 'proxy' ? !draft.modelUrl?.trim() : !draft.apiKey.trim())} onClick={save}>{t('save')}</button>
        {onForget && <button type="button" className="write__link" onClick={() => { void dialogs.confirm(t('forgetQuestion'), { yes: t('forget') }).then((ok) => { if (ok) onForget() }) }}>{t('forgetThese')}</button>}
      </div>
      {failed && <p role="alert">{failed}</p>}
      {/* The desktop app keeps its keys in the OS keychain, so it never shows these fields. */}
      <KeyLockSettings />
    </fieldset>
  )
}
