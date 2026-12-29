import { useCallback, useState } from 'react'
import { BACK_VIEW, useBackCloses } from '../shared-ui/back-layers'
import { dropDrafts, readDraft, useDraft } from '../shared-ui/drafts'
import { LOCAL_SERVER_DEFAULT_URL } from '@buildaharness/runtime'
import { listServerModels } from '../server-models'
import {
  PROVIDER_SETUP,
  checkApiKeyFormat,
  cleanApiKey,
  testApiKey,
  type AssistantConfig,
  type KeyTestResult,
  type KeyedBackend,
} from '@buildaharness/aielia'
import { OpenRouterConnect, useOpenRouterOffered } from '../shared-ui/OpenRouterConnect'

interface Props {
  /** True on the Tauri desktop build. */
  isDesktop: boolean
  /** Persists the choice and starts the assistant. Rejections are shown inline. */
  onComplete: (patch: Partial<AssistantConfig>) => Promise<void>
  /** "Set up later" — leaves config untouched; the wizard returns on next launch. */
  onSkip: () => void
  /** Test seam — defaults to the real provider check. */
  testKey?: (backend: KeyedBackend, key: string) => Promise<KeyTestResult>
  /** Test seam — the models a server offers, undefined when it does not answer. */
  listModels?: (address: string) => Promise<string[] | undefined>
}

type Step = { kind: 'choose' } | { kind: 'key'; backend: KeyedBackend } | { kind: 'local' }

/**
 * First-launch setup for the desktop app and the web build: the GUI counterpart of the CLI's
 * first-run.ts, sharing its provider names, key-format checks and live key test through
 * @buildaharness/aielia's provider-setup.ts. Written for someone who has never heard of an API key.
 */
function ExternalLink({ url, label, isDesktop, copied, onCopy }: { url: string; label: string; isDesktop: boolean; copied: boolean; onCopy: (url: string) => Promise<void> }): React.JSX.Element {
  // Desktop's webview has no way to open the system browser, so offer the address to copy instead.
  return isDesktop ? (
    <p className="setup__hint">
      Open <code>{label}</code> in your web browser{' '}
      <button type="button" className="setup__link-button" onClick={() => void onCopy(url)}>Copy link</button>
      {copied ? ' — copied!' : ''}
    </p>
  ) : (
    <p className="setup__hint">
      <a href={url} target="_blank" rel="noopener noreferrer">{label}</a>
    </p>
  )
}

export function SetupWizard({ isDesktop, onComplete, onSkip, testKey = testApiKey, listModels = listServerModels }: Props): React.JSX.Element {
  const connectOffered = useOpenRouterOffered()
  const [step, setStep] = useState<Step>({ kind: 'choose' })
  // What is typed outlasts the setup being closed by Back. In memory only: one of them is a key.
  const { value: key, set: setKey } = useDraft('setup:key', '', { memoryOnly: true })
  const [showKey, setShowKey] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [warning, setWarning] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const focusKey = useCallback((box: HTMLInputElement | null) => {
    if (!box) return
    box.focus({ preventScroll: true })
    window.scrollTo?.(0, 0)
  }, [])

  async function finish(patch: Partial<AssistantConfig>): Promise<void> {
    setBusy(true)
    try {
      await onComplete(patch)
      dropDrafts('setup:')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong saving your settings. Please try again.')
      setBusy(false)
    }
  }

  async function handleSubmitKey(backend: KeyedBackend, ignoreUnverified: boolean): Promise<void> {
    setError(null)
    if (!ignoreUnverified) setWarning(null)
    const cleaned = cleanApiKey(key)
    const formatProblem = checkApiKeyFormat(backend, cleaned)
    if (formatProblem) {
      setError(formatProblem)
      return
    }
    if (!ignoreUnverified) {
      setBusy(true)
      const result = await testKey(backend, cleaned)
      setBusy(false)
      if (result.status === 'invalid') {
        setError(result.message)
        return
      }
      if (result.status === 'unverified') {
        // Let the user decide rather than silently saving a key that might be wrong.
        setWarning(result.message)
        return
      }
    }
    await finish({ llmBackend: backend, apiKey: cleaned })
  }

  const { value: address, set: setAddress } = useDraft('setup:address', LOCAL_SERVER_DEFAULT_URL, { memoryOnly: true })
  const { value: model, set: setModel } = useDraft('setup:model', '', { memoryOnly: true })
  const [models, setModels] = useState<string[]>([])

  async function findModels(): Promise<void> {
    setError(null)
    setBusy(true)
    let found: string[] | undefined
    try {
      found = await listModels(address)
    } catch (err) {
      return setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
    if (!found) return setError('No answer from that address. Check that the server is running and allows this page, or type the model name.')
    setModels(found)
    // Read now, not as it was when the search began: the person may have typed one meanwhile.
    if (!readDraft<string>('setup:model')?.value) setModel(found[0] ?? '')
  }

  async function copyLink(url: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
    } catch {
      setCopied(false)
    }
  }

  const toChoice = (): void => { setStep({ kind: 'choose' }); setError(null); setWarning(null) }
  useBackCloses(step.kind !== 'choose', toChoice, BACK_VIEW)

  if (step.kind === 'key') {
    const info = PROVIDER_SETUP.find((p) => p.backend === step.backend)!
    return (
      <div className="setup" role="main">
        <div className="setup__card">
          <button type="button" className="setup__back" onClick={toChoice}>
            ← Back
          </button>
          <h1>Connect {info.name}</h1>
          {step.backend === 'openrouter' && <OpenRouterConnect />}
          <p>Don’t have an account yet? No problem — here’s how to get a key:</p>
          <ol className="setup__steps">
            {info.steps.map((step) => <li key={step}>{step}</li>)}
          </ol>
          <ExternalLink url={info.keyUrl} label={info.keyUrlLabel} isDesktop={isDesktop} copied={copied} onCopy={copyLink} />
          {info.safety && (
            <details className="setup__safety" open>
              <summary>🛡️ {info.safety.title}</summary>
              <ol className="setup__steps">
                {info.safety.steps.map((step) => <li key={step}>{step}</li>)}
              </ol>
              <ExternalLink url={info.safety.url} label={info.safety.urlLabel} isDesktop={isDesktop} copied={copied} onCopy={copyLink} />
            </details>
          )}
          {info.guide && (
            <>
              <p className="setup__hint">Want every step spelled out, with the spending limit? See the step-by-step guide:</p>
              <ExternalLink url={info.guide.url} label={info.guide.label} isDesktop={isDesktop} copied={copied} onCopy={copyLink} />
            </>
          )}
          <p className="setup__hint">
            An API key is like a password that lets Aielia use your {info.name} account. It is stored{' '}
            {isDesktop ? 'in your computer’s secure keychain' : 'only in this browser, on this device'} and is only ever sent to {info.name}.
          </p>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void handleSubmitKey(step.backend, warning !== null)
            }}
          >
            <label className="setup__label" htmlFor="setup-api-key">API key</label>
            <div className="setup__key-row">
              <input
                id="setup-api-key"
                type={showKey ? 'text' : 'password'}
                value={key}
                onChange={(e) => { setKey(e.target.value); setError(null); setWarning(null) }}
                placeholder={`${info.keyPrefix}…`}
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="off"
                spellCheck={false}
                // Without scrolling to it: the title and "Back" above it must be what the step opens on.
                ref={focusKey}
                disabled={busy}
              />
              <button type="button" onClick={() => setShowKey((s) => !s)}>{showKey ? 'Hide' : 'Show'}</button>
            </div>
            {error && <p className="setup__error" role="alert">{error}</p>}
            {warning && <p className="setup__warning" role="status">{warning}</p>}
            <button type="submit" className="setup__primary" disabled={busy || key.trim() === ''}>
              {busy ? 'Checking…' : warning ? 'Continue anyway' : 'Check and start'}
            </button>
          </form>
        </div>
      </div>
    )
  }

  if (step.kind === 'local') {
    return (
      <div className="setup" role="main">
        <div className="setup__card">
          <button type="button" className="setup__back" onClick={toChoice}>← Back</button>
          <h1>Connect your own server</h1>
          <p>Any server that speaks the OpenAI chat format works, such as Ollama or LM Studio. Your messages go to that server and no key is sent. Web search and page reading, if you use them, go to separate services.</p>
          <form onSubmit={(e) => { e.preventDefault(); void finish({ llmBackend: 'local', localUrl: address.trim(), model: model.trim() }) }}>
            <label className="setup__label" htmlFor="setup-address">Server address</label>
            <div className="setup__key-row">
              <input id="setup-address" value={address} onChange={(e) => { setAddress(e.target.value); setError(null) }} spellCheck={false} disabled={busy} />
              <button type="button" disabled={busy || !address.trim()} onClick={() => void findModels()}>Find models</button>
            </div>
            <label className="setup__label" htmlFor="setup-model">Model</label>
            <div className="setup__key-row">
              <input id="setup-model" list="setup-models" value={model} onChange={(e) => setModel(e.target.value)} placeholder="for example llama3.1" spellCheck={false} disabled={busy} />
              <datalist id="setup-models">{models.map((m) => <option key={m} value={m} />)}</datalist>
            </div>
            {error && <p className="setup__error" role="alert">{error}</p>}
            <button type="submit" className="setup__primary" disabled={busy || !address.trim() || !model.trim()}>Start</button>
          </form>
        </div>
      </div>
    )
  }

  return (
    <div className="setup" role="main">
      <div className="setup__card">
        <h1>Welcome to Aielia 👋</h1>
        <p>Aielia needs an AI model to think with. Let’s connect one — it takes about a minute.</p>

        <OpenRouterConnect />
        <h2 className="setup__subhead">{connectOffered ? 'Or choose a provider and paste a key' : 'Choose a provider and paste a key'}</h2>
        {PROVIDER_SETUP.map((p) => (
          <button key={p.backend} type="button" className="setup__option" disabled={busy} onClick={() => setStep({ kind: 'key', backend: p.backend })}>
            <span className="setup__option-title">{p.name}{p.backend === 'openrouter' && <span className="setup__badge">Easiest start</span>}</span>
            <span className="setup__option-desc">{p.blurb}</span>
          </button>
        ))}

        <button type="button" className="setup__option" disabled={busy} onClick={() => setStep({ kind: 'local' })}>
          <span className="setup__option-title">Local or other server</span>
          <span className="setup__option-desc">A model running on your computer (Ollama, LM Studio) or your own server.</span>
        </button>

        {error && <p className="setup__error" role="alert">{error}</p>}
        <button type="button" className="setup__skip" onClick={onSkip}>Set up later</button>
      </div>
    </div>
  )
}
