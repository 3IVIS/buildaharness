import { OpenRouterConnect } from '../shared-ui/OpenRouterConnect'
import { ExportMenu } from '../shared-ui/ExportMenu'
import { TEXT_CHOICES, type TextFormat } from '../shared-ui/export-document'
import { Hint } from '../shared-ui/Hint'
import { KeyLockSettings } from '../shared-ui/KeyLockSettings'
import { keyLock } from '../shared-ui/key-lock'
import { editedSecret, selectStored } from '../stored-secret'
import { Fragment, useEffect, useReducer, useRef, useState } from 'react'
import { useDraft } from '../shared-ui/drafts'
import { startFailure } from '../shared-ui/safe-storage'
import { createWebTools } from '../web-context'
import {
  validateConfig,
  ConfigValidationError,
  CONFIG_KEYS,
  SETUP_GUIDES,
  webSearchPatch,
  checkWebSearch,
  type WebSearchCheck,
  formatMemorySummary,
  PLAN_MODE_HELP,
  LAYER_SETTINGS,
  isToggleable,
  followersOf,
  unmetRequirements,
  type AssistantConfig,
  type LayerGroup,
  type MemorySummary,
  type DoctorCheck,
} from '@buildaharness/aielia'
import { LLM_BACKEND_LABEL, LLM_MODEL_PLACEHOLDER, DIRECT_API_BACKENDS, DEFAULT_SHELL_TIMEOUT_MS, isSettingPinned, initialSettingsForm, settingsFormReducer, submitSettingsForm, positiveNumberOrUndefined, saveButtonLabel, sessionMessagesLine, timeoutView, layerGroupViews, usageTableView, LOCAL_SERVER_DEFAULT_URL, healthRowsView, type TokenUsage } from '@buildaharness/runtime'
import { ENV_VAR_FOR_CONFIG_KEY } from '../browser-config'
import { useServerModels } from '../server-models'
import { DeleteAll } from '../shared-ui/DeleteAll'

const LAYER_GROUPS: readonly [LayerGroup, string][] = [
  ['escalation', 'Checks, on by default'],
  ['behaviour', 'Other behaviours, on by default'],
  ['opt_in', 'Off by default'],
  ['floor', 'Safety floor'],
]

type Unsaved = Record<string, { from: unknown; to: unknown }>
const NONE_UNSAVED: Unsaved = {}
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

const BACKEND_LABEL = LLM_BACKEND_LABEL
const MODEL_PLACEHOLDER = LLM_MODEL_PLACEHOLDER

interface Props {
  config: AssistantConfig
  overriddenKeys: ReadonlySet<keyof AssistantConfig>
  /** Layer ids whose AUDIT_* flag is set outside Settings, so the saved choice has no effect (shown disabled). */
  layerPins?: ReadonlySet<string>
  /** Hides the Connection section (proxy/token/model don't apply — desktop always talks to the user's own claude-cli session) and shows the Workspace section instead. */
  isDesktop: boolean
  /** T7: true for one render right after this app just migrated a pre-existing plaintext apiKey into the OS keychain — shows a one-time notice, then the caller (App.tsx) clears it. Always false on the browser build. */
  apiKeyMigrationNotice: boolean
  /** True while a turn is in flight — Save/Cancel disable rather than racing a live turn. */
  busy: boolean
  onSave: (patch: Partial<AssistantConfig>) => Promise<void>
  onCancel: () => void
  /** Desktop-only: opens the native folder picker (Tauri's choose_workspace_directory command). Resolves null if the user cancelled. */
  onPickWorkspaceDirectory?: () => Promise<string | null>
  /** Desktop-only: the workspace folder the host is using, which can differ from the one in `config` (a folder the user did not confirm). */
  activeWorkspace?: { root: string; chosen: boolean }
  /** GUI equivalents of the CLI's /status (transcript length), /memory, /cost, and /doctor — App.tsx populates these when Settings opens (see loadDiagnostics). null/undefined means "still loading", not "empty". */
  transcriptLength: number
  /** Desktop app version (from the Tauri shell); absent in a browser tab, where no About line is shown. */
  appVersion?: string
  memorySummary: MemorySummary | null
  lastTurnUsage?: TokenUsage
  sessionUsage?: TokenUsage
  healthChecks: DoctorCheck[] | null
  /** The CLI's spend-cap status line (formatSpendCapStatus); undefined when no limit is set. */
  spendCapLine?: string
  /** Browser only: removes everything the chat keeps in this browser (conversation, memory, settings and keys). Absent on desktop, where the data lives in files. */
  onDeleteAll?: () => void
  /** Open the Memory panel (what Aielia remembers about you). */
  onOpenMemory?: () => void
  /** Open the Goals panel (goal threads for this session). */
  onOpenGoals?: () => void
  /** Save this conversation in the chosen format. */
  onExport?: (format: TextFormat) => void
  canExport?: boolean
  /** Sections of the screen's owner that apply at once (the tool servers), drawn with the others, above Save and Cancel. */
  children?: React.ReactNode
}

function isPinned(overriddenKeys: ReadonlySet<keyof AssistantConfig>, key: keyof AssistantConfig): boolean {
  return isSettingPinned(overriddenKeys, key)
}

/** A labelled row whose control is a button: a div, not a label, so the button keeps its own name. */
function ActionRow({ label, hint, children }: { label: string; hint: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <div className="settings__field">
      <span className="settings__field-label">{label}<Hint text={hint} /></span>
      {children}
    </div>
  )
}

function FieldRow({ label, pinnedBy, hint, children }: { label: string; pinnedBy?: string; hint?: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <label className="settings__field">
      <span className="settings__field-label">
        {label}
        {hint ? <Hint text={hint} /> : null}
        {pinnedBy ? <span className="settings__pinned"> (pinned by {pinnedBy})</span> : null}
      </span>
      {children}
    </label>
  )
}


/**
 * A number box that keeps what is typed as typed. A box rewritten from the parsed number on every key loses "0." on the way to "0.05" and
 * saves 5 instead. `onValid` says whether the box holds something that can be saved: empty (none), or a number above zero.
 */
function NumberField({ label, value, integer, disabled, placeholder, onChange, onValid }: {
  label: string; value: number | undefined; integer?: boolean; disabled: boolean; placeholder: string; onChange: (value: number | undefined) => void; onValid: (ok: boolean) => void
}): React.JSX.Element {
  const [text, setText] = useState(value === undefined ? '' : String(value))
  const read = (typed: string): { ok: boolean; value: number | undefined } => {
    if (typed.trim() === '') return { ok: true, value: undefined }
    const n = Number(typed.trim())
    return Number.isFinite(n) && n > 0 && (!integer || Number.isInteger(n)) ? { ok: true, value: n } : { ok: false, value: undefined }
  }
  const last = useRef(value)
  // Changed from outside (a saved setting arriving): show that.
  useEffect(() => {
    if (value === last.current) return
    last.current = value
    setText(value === undefined ? '' : String(value))
  }, [value])
  const bad = !read(text).ok
  useEffect(() => { onValid(!bad); return () => onValid(true) }, [bad]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <input
        type="text"
        inputMode={integer ? 'numeric' : 'decimal'}
        aria-label={label}
        aria-invalid={bad || undefined}
        value={text}
        disabled={disabled}
        placeholder={placeholder}
        onChange={(e) => {
          setText(e.target.value)
          const next = read(e.target.value)
          if (!next.ok) return
          last.current = next.value
          onChange(next.value)
        }}
      />
      {bad && <span className="settings__warning" role="alert">{integer ? 'Enter a whole number above 0' : 'Enter a number above 0 (with a point for decimals)'}, or leave it empty for no limit.</span>}
    </>
  )
}

/** A refused save in words about the fields on this screen, not the names the settings are stored under. */
function plainProblem(message: string): string {
  const backend = /^llmBackend "([^"]+)" requires (apiKey|model)/.exec(message)
  if (backend) {
    const name = BACKEND_LABEL[backend[1] as AssistantConfig['llmBackend']] ?? backend[1]
    return backend[2] === 'apiKey' ? `Enter an API key for ${name}, or choose another service under Provider.` : `Enter a model name for ${name}, under Provider.`
  }
  if (message.startsWith('enableWeb requires braveApiKey')) return 'Web search needs a Brave API key. Enter one under Web search, or switch web search off.'
  return message
}

/** Usage as a small table (tokens + estimated cost per row); the model is the shared settings view's `usageTableView`. */
function UsageTable({ lastTurn, session, backend }: { lastTurn?: TokenUsage; session: TokenUsage; backend: AssistantConfig['llmBackend'] }): React.JSX.Element {
  const view = usageTableView(lastTurn, session, backend)
  if (view.empty) return <div className="settings__diagnostics-block">{view.text}</div>
  return (
    <>
      <table className="settings__usage-table">
        <thead>
          <tr><th scope="col">&nbsp;</th><th scope="col">Tokens</th><th scope="col">Cost</th></tr>
        </thead>
        <tbody>
          {view.rows.map((r) => (
            <tr key={r.label}>
              <th scope="row">{r.label}</th>
              <td>{r.tokens}</td>
              <td>{r.cost}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {view.footnote && <div className="settings__hint">{view.footnote}</div>}
    </>
  )
}

function HealthList({ checks }: { checks: DoctorCheck[] | null }): React.JSX.Element {
  if (!checks) return <div className="settings__diagnostics-block">Checking…</div>
  return (
    <ul className="settings__health-list">
      {healthRowsView(checks).map((c) => (
        <li key={c.label} className={c.ok ? 'settings__health--ok' : 'settings__health--fail'}>
          <span className="settings__health-icon" aria-label={c.ok ? 'OK' : 'Failed'}>{c.icon}</span>
          <span>{c.text}</span>
        </li>
      ))}
    </ul>
  )
}
/** A folder path that wraps after a `/` or `\` rather than in the middle of a name. The text itself is unchanged. */
function breakAtSeparators(path: string): React.ReactNode {
  return path.split(/(?<=[\\/])/).map((part, i) => <Fragment key={i}>{i > 0 && <wbr />}{part}</Fragment>)
}

export function SettingsScreen({
  config,
  overriddenKeys,
  layerPins = new Set<string>(),
  isDesktop,
  apiKeyMigrationNotice,
  busy,
  onSave,
  onCancel,
  onPickWorkspaceDirectory,
  activeWorkspace,
  transcriptLength,
  appVersion,
  memorySummary,
  lastTurnUsage,
  sessionUsage,
  healthChecks,
  spendCapLine,
  onDeleteAll,
  onOpenMemory,
  onOpenGoals,
  onExport,
  canExport,
  children,
}: Props): React.JSX.Element {
  // Changes not saved yet survive the panel or screen being left. In memory only (some are keys). A setting changed elsewhere since wins.
  const unsaved = useDraft<Unsaved>('chat:settings', NONE_UNSAVED, { memoryOnly: true })
  const [{ form, error, saving, pickedWorkspace }, dispatch] = useReducer(settingsFormReducer<AssistantConfig>, config, (c) => initialSettingsForm<AssistantConfig>({
    ...c,
    ...Object.fromEntries(Object.entries(unsaved.value).filter(([k, e]) => same(c[k as keyof AssistantConfig], e.from)).map(([k, e]) => [k, e.to])),
  }))
  useEffect(() => {
    const changed = Object.entries(form).filter(([k, v]) => !same(config[k as keyof AssistantConfig], v))
    unsaved.set(changed.length === 0 ? NONE_UNSAVED : Object.fromEntries(changed.map(([k, v]) => [k, { from: config[k as keyof AssistantConfig], to: v }])))
  }, [form, config]) // eslint-disable-line react-hooks/exhaustive-deps
  const cancel = (): void => { unsaved.clear(); onCancel() }
  const errorRef = useRef<HTMLDivElement>(null)
  const [badNumbers, setBadNumbers] = useState<{ cost?: boolean; calls?: boolean }>({})
  const [, redraw] = useReducer((n: number) => n + 1, 0)
  const keyState = keyLock.state()
  const localModels = useServerModels(form.llmBackend === 'local' ? form.localUrl ?? LOCAL_SERVER_DEFAULT_URL : undefined)

  const [webCheck, setWebCheck] = useState<WebSearchCheck | 'running' | null>(null)

  /** One step: switching web search on also picks the route that works here. */
  function toggleWeb(on: boolean): void {
    setWebCheck(null)
    if (!on) return set('enableWeb', false)
    const patch = webSearchPatch(!isDesktop)
    set('enableWeb', true)
    if (!pinned('webBackend')) set('webBackend', patch.webBackend)
  }

  /** A real search with what is on the screen, before anything is saved. */
  async function testWeb(): Promise<void> {
    setWebCheck('running')
    const tools = await createWebTools(form, isDesktop)
    setWebCheck(await checkWebSearch(tools.search, { proxyUrl: !isDesktop && form.webBackend === 'proxy' ? form.proxyUrl : undefined }))
  }

  function set<K extends keyof AssistantConfig>(key: K, value: AssistantConfig[K]): void {
    dispatch({ type: 'set', key, value })
  }

  const layerEnv = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {}

  function pinned(key: keyof AssistantConfig): boolean {
    return isPinned(overriddenKeys, key)
  }

  /** Stores a layer choice only when it differs from the layer's default, so "default" stays default if the default later changes. */
  function setLayer(id: string, on: boolean, defaultOn: boolean): void {
    dispatch({ type: 'layer', id, on, defaultOn })
  }

  function handleSave(): Promise<void> {
    // Only the keys that actually changed — pinned fields render disabled inputs above, so
    // form[key] never diverges from config[key] for those; this patch can never touch them.
    return submitSettingsForm<AssistantConfig>({
      form,
      config,
      keys: CONFIG_KEYS,
      touchesFields: ['enableWeb', 'braveApiKey'],
      // Validate what the user changed, not what the build shipped with. The hosted /chat build turns web
      // search on by default but has no Brave key, so validating the untouched web fields blocked every
      // unrelated save (e.g. picking a model) with an error that sat far below the Save button. The web
      // rule still applies the moment the edit touches web search or the Brave key.
      validate: (patch, touchesWeb) => {
        try {
          validateConfig(patch, touchesWeb ? config : { ...config, enableWeb: false })
          return null
        } catch (err) {
          return err instanceof ConfigValidationError ? plainProblem(err.message) : 'Invalid settings.'
        }
      },
      fallbackMessage: 'Invalid settings.',
      save: onSave,
      dispatch,
      // The form is long and Save sits in the footer: bring the message into view so a failed save is never silent.
      onInvalid: () => { setTimeout(() => errorRef.current?.scrollIntoView?.({ block: 'center', behavior: 'smooth' }), 0) },
    }).catch((error: unknown) => {
      console.error('[could not save the settings]', error)
      dispatch({ type: 'error', error: `The settings could not be applied: ${startFailure(error)}` })
      setTimeout(() => errorRef.current?.scrollIntoView?.({ block: 'center', behavior: 'smooth' }), 0)
    })
  }

  async function handlePickWorkspace(): Promise<void> {
    if (!onPickWorkspaceDirectory) return
    const path = await onPickWorkspaceDirectory()
    if (!path) return
    dispatch({ type: 'picked', path })
  }

  // A running turn no longer locks the screen: it can be opened, edited and left, and Save is deferred until the turn ends.
  const disabled = saving

  return (
    <div className="settings">
      <div className="settings__header">
        <button type="button" className="settings__back" onClick={cancel}>← Back</button>
        <div className="settings__title">Settings</div>
      </div>

      <div className="settings__body">
        <section className="settings__section">
          <h2>Provider</h2>
          <FieldRow hint="The AI service that answers you. Direct options use your own key from that provider." label="LLM backend" pinnedBy={pinned('llmBackend') ? ENV_VAR_FOR_CONFIG_KEY.llmBackend : undefined}>
            <select
              aria-label="LLM backend"
              value={form.llmBackend}
              disabled={disabled || pinned('llmBackend')}
              onChange={(e) => {
                // A model name of your own server means nothing to a provider.
                if (form.llmBackend === 'local' && !pinned('model')) set('model', undefined)
                set('llmBackend', e.target.value as AssistantConfig['llmBackend'])
              }}
            >
              <option value="proxy">{BACKEND_LABEL.proxy}</option>
              {/* claude-cli is never a pickable choice (browser or desktop) — it's selected only via ASSISTANT_LLM_BACKEND. Shown, pinned, so the select isn't blank when the env var set it. */}
              {form.llmBackend === 'claude-cli' && <option value="claude-cli">{BACKEND_LABEL['claude-cli']}</option>}
              <option value="anthropic">{BACKEND_LABEL.anthropic}</option>
              <option value="openai">{BACKEND_LABEL.openai}</option>
              <option value="openrouter">{BACKEND_LABEL.openrouter}</option>
              <option value="deepseek">{BACKEND_LABEL.deepseek}</option>
              <option value="local">{BACKEND_LABEL.local}</option>
            </select>
          </FieldRow>

          {form.llmBackend === 'local' && (
            <FieldRow hint="The address of an OpenAI-compatible server, such as Ollama or LM Studio, ending in /v1. No key is sent. Put the model's name below. In a browser the server must allow this page (for Ollama, set OLLAMA_ORIGINS)." label="Server address" pinnedBy={pinned('localUrl') ? ENV_VAR_FOR_CONFIG_KEY.localUrl : undefined}>
              <input aria-label="Server address" value={form.localUrl ?? ''} placeholder={LOCAL_SERVER_DEFAULT_URL} disabled={disabled || pinned('localUrl')} onChange={(e) => set('localUrl', e.target.value || undefined)} />
            </FieldRow>
          )}

          {form.llmBackend === 'proxy' && (
            <>
              <FieldRow hint="The address of a model proxy you run yourself (a self-hosted @buildaharness/proxy)." label="Proxy URL" pinnedBy={pinned('proxyUrl') ? ENV_VAR_FOR_CONFIG_KEY.proxyUrl : undefined}>
                <input value={form.proxyUrl} disabled={disabled || pinned('proxyUrl')} onChange={(e) => set('proxyUrl', e.target.value)} />
              </FieldRow>
              <FieldRow hint="The access token your proxy asks for, if it asks for one." label="Auth token" pinnedBy={pinned('authToken') ? ENV_VAR_FOR_CONFIG_KEY.authToken : undefined}>
                <input type="password" value={form.authToken} disabled={disabled || pinned('authToken')} onFocus={selectStored} onChange={(e) => set('authToken', editedSecret(form.authToken, e.target.value))} />
              </FieldRow>
            </>
          )}

          {DIRECT_API_BACKENDS.has(form.llmBackend) && (
            <>
              <FieldRow hint="Your key from the provider. It is sent only to that provider." label="API key" pinnedBy={pinned('apiKey') ? ENV_VAR_FOR_CONFIG_KEY.apiKey : undefined}>
                <input
                  type="password"
                  value={form.apiKey ?? ''}
                  disabled={disabled || pinned('apiKey')}
                  onFocus={selectStored}
                  onChange={(e) => set('apiKey', editedSecret(form.apiKey, e.target.value) || undefined)}
                />
              </FieldRow>
              {form.llmBackend === 'openrouter' && !pinned('apiKey') && !pinned('llmBackend') && (
                <OpenRouterConnect blocked={CONFIG_KEYS.some((k) => k !== 'apiKey' && k !== 'llmBackend' && !same(config[k], form[k])) ? 'Save or discard your other changes first, so they are not lost.' : undefined} />
              )}
              {isDesktop ? (
                <p className="settings__info">
                  Stored in your OS keychain, not in the plaintext settings file.
                </p>
              ) : keyState !== 'off' ? (
                <p className="settings__info">Stored encrypted in this browser, behind your passphrase.</p>
              ) : (
                <p className="settings__warning">
                  Stored in plain text on this device, not an OS keychain — same trust boundary as the other secret
                  fields on this screen, but this is a real {BACKEND_LABEL[form.llmBackend]} key, not a self-hosted
                  proxy token, so a leaked config file is a bigger deal. Only enter a key you're comfortable having
                  sit in a local settings file.
                </p>
              )}
              {isDesktop && apiKeyMigrationNotice && (
                <p className="settings__info">
                  Your previously saved API key has been moved into your OS keychain — it no longer lives in the
                  plaintext settings file.
                </p>
              )}
            </>
          )}

          <FieldRow hint="Which model answers. Leave blank for the provider's default." label="Model" pinnedBy={pinned('model') ? ENV_VAR_FOR_CONFIG_KEY.model : undefined}>
            <input
              value={form.model ?? ''}
              disabled={disabled || pinned('model')}
              placeholder={MODEL_PLACEHOLDER[form.llmBackend]}
              list={localModels.length > 0 ? 'settings-models' : undefined}
              onChange={(e) => set('model', e.target.value || undefined)}
            />
            {localModels.length > 0 && <datalist id="settings-models">{localModels.map((m) => <option key={m} value={m} />)}</datalist>}
          </FieldRow>
          {/* The desktop app keeps its keys in the OS keychain; only a browser has keys to lock. */}
          {!isDesktop && <KeyLockSettings onChange={redraw} />}
        </section>

        <section className="settings__section">
          <h2>Web search</h2>
          <FieldRow hint="Lets Aielia search the web and read pages you point it to." label="Enable web search / fetch">
            <input type="checkbox" checked={form.enableWeb} disabled={disabled} onChange={(e) => toggleWeb(e.target.checked)} />
          </FieldRow>
          {form.enableWeb && (
            <>
              {/* webBackend is ignored on desktop (App.tsx's createWebTools always keeps the Tauri
                  direct path there regardless of this field) — only worth surfacing in the browser
                  build, where it actually picks which HTTP path web_search/fetch_url take. */}
              {!isDesktop && (
                <FieldRow hint="How searches and page reads are made. A browser tab needs the proxy; the desktop app reads pages directly." label="Backend">
                  <select
                    aria-label="Web backend"
                    value={form.webBackend}
                    disabled={disabled}
                    onChange={(e) => set('webBackend', e.target.value as AssistantConfig['webBackend'])}
                  >
                    <option value="direct">Direct (desktop only)</option>
                    <option value="proxy">Via proxy (works in the browser)</option>
                  </select>
                </FieldRow>
              )}
              {!isDesktop && form.webBackend === 'direct' && (
                <p className="settings__warning">
                  Direct calls Brave and fetched pages straight from this browser tab. Most of
                  those endpoints aren't CORS-enabled for arbitrary origins, so searches and page
                  fetches will typically fail with a fetch error. Switch to "Via proxy" to use web
                  search/fetch reliably in a plain browser tab.
                </p>
              )}
              {!isDesktop && form.webBackend === 'proxy' && form.llmBackend !== 'proxy' && (
                <FieldRow hint="The server that runs searches and page reads for a browser tab." label="Search proxy address" pinnedBy={pinned('proxyUrl') ? ENV_VAR_FOR_CONFIG_KEY.proxyUrl : undefined}>
                  <input aria-label="Search proxy address" value={form.proxyUrl} disabled={disabled || pinned('proxyUrl')} onChange={(e) => set('proxyUrl', e.target.value)} />
                </FieldRow>
              )}
              {!isDesktop && form.webBackend === 'proxy' && (
                <p className="settings__hint">
                  Search and page fetches route through the proxy at {form.proxyUrl || '(no proxy URL set)'} —
                  your Brave API key below, if set, is sent with each search request and never stored on the proxy.
                </p>
              )}
              <FieldRow hint="Your own Brave Search key. It is sent with each search and never stored by the proxy." label="Brave API key">
                <input
                  type="password"
                  value={form.braveApiKey ?? ''}
                  disabled={disabled}
                  onFocus={selectStored}
                  onChange={(e) => set('braveApiKey', editedSecret(form.braveApiKey, e.target.value) || undefined)}
                />
              </FieldRow>
              <p className="settings__hint">
                Need a Brave key? Step-by-step guide, with a monthly spending limit:{' '}
                <a href={SETUP_GUIDES.braveSearch.url} target="_blank" rel="noopener noreferrer">{SETUP_GUIDES.braveSearch.label}</a>
              </p>
              <button type="button" className="settings__test" disabled={disabled || webCheck === 'running'} onClick={() => void testWeb()}>
                {webCheck === 'running' ? 'Testing…' : 'Test web search'}
              </button>
              {webCheck && webCheck !== 'running' && <p className={webCheck.ok ? 'settings__info' : 'settings__warning'} role="status">{webCheck.message}</p>}
            </>
          )}
        </section>

        {/* A browser tab cannot run commands, so the Shell controls only exist in the desktop app. */}
        {isDesktop && (
        <section className="settings__section">
          <h2>Shell</h2>
          <FieldRow hint="Lets Aielia run terminal commands on this computer, each one only after you approve it." label="Enable shell commands">
            <input type="checkbox" checked={form.enableShell} disabled={disabled} onChange={(e) => set('enableShell', e.target.checked)} />
          </FieldRow>
          <p className="settings__info">
            {form.dangerouslySkipPermissions
              ? 'Approvals are off (see Advanced), but a system dialog still asks before each command runs.'
              : 'Each command asks for your approval before it runs, and again in a system dialog. Writing and undoing files does too.'}
          </p>
          {form.enableShell && (
            <FieldRow hint="A command that runs longer than this is stopped." label="Timeout (milliseconds)">
              <input
                type="number"
                min={1}
                step={1000}
                value={form.shellTimeoutMs ?? DEFAULT_SHELL_TIMEOUT_MS}
                disabled={disabled}
                onChange={(e) => set('shellTimeoutMs', positiveNumberOrUndefined(e.target.value))}
              />
              <span className="settings__hint-inline">
                {timeoutView(form.shellTimeoutMs, DEFAULT_SHELL_TIMEOUT_MS).seconds} s
                {timeoutView(form.shellTimeoutMs, DEFAULT_SHELL_TIMEOUT_MS).isDefault ? ' (default)' : ''}
              </span>
            </FieldRow>
          )}
        </section>
        )}

        <section className="settings__section">
          <h2>Appearance</h2>
          <FieldRow hint="Light, dark, or follow your device." label="Theme">
            <select
              aria-label="Theme"
              value={form.theme ?? 'system'}
              disabled={disabled}
              onChange={(e) => set('theme', e.target.value as NonNullable<AssistantConfig['theme']>)}
            >
              <option value="system">System</option>
              <option value="dark">Dark</option>
              <option value="light">Light</option>
            </select>
          </FieldRow>
        </section>

        <section className="settings__section">
          <h2>Advanced</h2>
          <FieldRow hint="Skips every “ask first” step. Only turn this on if you trust everything you send." label="⚠ Dangerously skip permissions">
            <input
              type="checkbox"
              checked={form.dangerouslySkipPermissions}
              disabled={disabled}
              onChange={(e) => set('dangerouslySkipPermissions', e.target.checked)}
            />
          </FieldRow>
          {form.dangerouslySkipPermissions && (
            <p className="settings__warning">
              Every approval prompt — risky-message confirmation, file-write review, shell-command review — is
              skipped automatically. Sandboxing itself (workspace scoping, timeouts, output limits) still applies;
              only the "ask first" step is gone. Equivalent to Claude Code's own --dangerously-skip-permissions.
              {isDesktop && ' The system dialog before a shell command stays, and a system dialog asks once before files are written without asking.'}
            </p>
          )}
        </section>

        <section className="settings__section">
          <h2>Limits</h2>
          <FieldRow hint="Stops taking new messages once this session's estimated cost reaches the limit." label="Session cost limit (USD)">
            <NumberField
              label="Session cost limit (USD)"
              value={form.sessionCostLimitUsd}
              disabled={disabled || pinned('sessionCostLimitUsd')}
              placeholder="no limit"
              onChange={(v) => set('sessionCostLimitUsd', v)}
              onValid={(ok) => setBadNumbers((was) => ({ ...was, cost: !ok }))}
            />
          </FieldRow>
          <FieldRow hint="Stops taking new messages after this many model calls in one session." label="Session call limit">
            <NumberField
              label="Session call limit"
              integer
              value={form.sessionCallLimit}
              disabled={disabled || pinned('sessionCallLimit')}
              placeholder="no limit"
              onChange={(v) => set('sessionCallLimit', v)}
              onValid={(ok) => setBadNumbers((was) => ({ ...was, calls: !ok }))}
            />
          </FieldRow>
          <p className="settings__info">With a limit set, Aielia stops taking new messages once this session reaches it. Empty means no limit.</p>
          <FieldRow hint="When a request is unclear, Aielia asks a question instead of guessing." label="Ask before guessing (ambiguity guard)">
            <select
              aria-label="Ambiguity guard"
              value={form.ambiguityGuardMode ?? 'default'}
              disabled={disabled || pinned('ambiguityGuardMode')}
              onChange={(e) => set('ambiguityGuardMode', e.target.value === 'default' ? undefined : (e.target.value as NonNullable<AssistantConfig['ambiguityGuardMode']>))}
            >
              <option value="default">Default</option>
              <option value="enabled">On</option>
              <option value="disabled">Off</option>
            </select>
          </FieldRow>
        </section>

        <section className="settings__section">
          <h2>Plans</h2>
          <FieldRow label="Durable plans" pinnedBy={pinned('planMode') ? ENV_VAR_FOR_CONFIG_KEY.planMode : undefined}>
            <select
              aria-label="Durable plans"
              value={form.planMode ?? 'legacy'}
              disabled={disabled || pinned('planMode')}
              onChange={(e) => set('planMode', e.target.value as NonNullable<AssistantConfig['planMode']>)}
            >
              <option value="legacy">Off (default)</option>
              <option value="gated">On: draft a plan and ask first</option>
            </select>
          </FieldRow>
          <p className="settings__info">{PLAN_MODE_HELP}</p>
        </section>

        <section className="settings__section">
          <h2>Memory engine</h2>
          <FieldRow label="How facts are kept" pinnedBy={pinned('memoryEngine') ? ENV_VAR_FOR_CONFIG_KEY.memoryEngine : undefined}>
            <select
              aria-label="How facts are kept"
              value={form.memoryEngine ?? 'classic'}
              disabled={disabled || pinned('memoryEngine')}
              onChange={(e) => set('memoryEngine', e.target.value as NonNullable<AssistantConfig['memoryEngine']>)}
            >
              <option value="classic">Current (default)</option>
              <option value="package">New, early release</option>
            </select>
          </FieldRow>
          <p className="settings__info">The new memory reads what you write after each reply, which uses one or two extra model calls per message. The first time, what Aielia already remembers is copied across and the old copy is kept. What it learns afterwards stays in the new memory, so you will not see it if you switch back.</p>
        </section>

        {isDesktop && (
          <section className="settings__section">
            <h2>Workspace</h2>
            <FieldRow label="Directory">
              <div className="settings__workspace-row">
                <span className="settings__workspace-path">
                  {breakAtSeparators(pickedWorkspace ?? (activeWorkspace ? (activeWorkspace.chosen ? activeWorkspace.root : `${activeWorkspace.root} (default)`) : form.workspaceRoot) ?? '(default folder)')}
                </span>
                <button type="button" onClick={handlePickWorkspace} disabled={disabled}>Choose…</button>
              </div>
            </FieldRow>
          </section>
        )}

        <section className="settings__section">
          <h2>Reasoning layers</h2>
          <p className="settings__info">
            Extra checks and behaviours on top of Aielia; each can cost model calls when it fires. Approval staging is always on and not listed.
          </p>
          {layerGroupViews({ groups: LAYER_GROUPS, layers: LAYER_SETTINGS, isToggleable, choices: form.layers, pins: layerPins, unmet: (l) => unmetRequirements(l, form.layers, layerPins, layerEnv), followers: followersOf }).map((group) => (
            <details key={group.group} className="settings__layer-group" open={group.needsAttention || undefined}>
              <summary>
                {group.title} <span className="settings__pinned">({group.on} of {group.total} on)</span>
              </summary>
              {group.rows.map((row) => {
                const layer = LAYER_SETTINGS.find((l) => l.id === row.id)!
                return (
                  <div key={row.id} className="settings__layer">
                    <label className="settings__layer-row">
                      <input
                        type="checkbox"
                        aria-label={row.id}
                        checked={row.checked}
                        disabled={disabled || row.pinned}
                        onChange={(e) => setLayer(row.id, e.target.checked, layer.defaultOn)}
                      />
                      <span className="settings__layer-name">{row.id}</span>
                      {row.caution ? <span className="settings__layer-flag" title="Read the caution under Details before switching this off"> ⚠</span> : null}
                      <span className="settings__layer-summary">{row.summary}</span>
                      {row.pinned ? <span className="settings__pinned"> (pinned by {row.pinnedBy})</span> : null}
                    </label>
                    {row.needs ? <div className="settings__layer-need">{row.needs}</div> : null}
                    <details className="settings__layer-more">
                      <summary>Details</summary>
                      <div>{row.cost}</div>
                      {row.caution ? <div>Caution: {row.caution}</div> : null}
                      {row.controls ? <div>{row.controls}</div> : null}
                    </details>
                  </div>
                )
              })}
            </details>
          ))}
        </section>

        <section className="settings__section">
          <h2>Diagnostics</h2>
          {appVersion && <p className="settings__info">Aielia {appVersion}</p>}
          <div className="settings__field-label">Session</div>
          <pre className="settings__diagnostics-block">{sessionMessagesLine(transcriptLength)}</pre>

          <div className="settings__field-label">Memory</div>
          <pre className="settings__diagnostics-block">{memorySummary ? formatMemorySummary(memorySummary) : 'Loading…'}</pre>

          <div className="settings__field-label">Usage</div>
          <UsageTable lastTurn={lastTurnUsage} session={sessionUsage ?? { inputTokens: 0, outputTokens: 0 }} backend={config.llmBackend} />
          {spendCapLine && <div className="settings__hint">Spend cap: {spendCapLine}</div>}

          <div className="settings__field-label">Health</div>
          <HealthList checks={healthChecks} />
        </section>

        {(onOpenMemory || onOpenGoals) && (
          <section className="settings__section">
            <h2>Memory and goals</h2>
            {onOpenMemory && (
              <ActionRow hint="Review, confirm, undo or switch off what Aielia remembers about you." label="Memory">
                <button type="button" onClick={onOpenMemory}>Review what Aielia remembers</button>
              </ActionRow>
            )}
            {onOpenGoals && (
              <ActionRow hint="The goals Aielia is tracking in this conversation." label="Goals">
                <button type="button" onClick={onOpenGoals}>Review goals for this session</button>
              </ActionRow>
            )}
          </section>
        )}

        {(onExport || onDeleteAll) && (
          <section className="settings__section">
            <h2>Your data</h2>
            {onDeleteAll && <p className="settings__info">Everything Aielia keeps lives in this browser: the conversation, what it remembers about you, your settings and your keys.</p>}
            {onExport && (
              <ActionRow hint="Saves your messages and Aielia's replies from this conversation as PDF, Word, a web page or Markdown." label="Conversation">
                <ExportMenu text="Download this conversation" choices={TEXT_CHOICES} disabled={!canExport} onExport={onExport} />
              </ActionRow>
            )}
            {onDeleteAll && (
              <>
                <DeleteAll className="settings__danger" label="Delete all my data" question="Delete everything Aielia keeps in this browser? That is the conversation, what it remembers about you, your settings, and every saved key and token, including those of Write, Email, Plan, Routines and your tool servers, and the passphrase over them. Your articles, plans and routines are kept. This cannot be undone." busy={disabled} onDeleteAll={onDeleteAll} />
                <p className="settings__hint">Removes it all from this browser and reloads the page. Articles in Aielia Write are kept. This cannot be undone.</p>
              </>
            )}
          </section>
        )}

        {children}

        {error && <div className="settings__error" role="alert" ref={errorRef}>{error}</div>}
        {busy && <p className="settings__info">Aielia is still replying. Changes are saved as soon as the reply finishes.</p>}
      </div>

      <div className="settings__footer">
        {(badNumbers.cost || badNumbers.calls) && <span className="settings__warning">To save, correct the {[badNumbers.cost && 'session cost limit', badNumbers.calls && 'session call limit'].filter(Boolean).join(' and the ')}.</span>}
        <button type="button" className="settings__save" onClick={() => void handleSave()} disabled={disabled || Boolean(badNumbers.cost || badNumbers.calls)}>
          {saveButtonLabel({ saving, busy })}
        </button>
        <button type="button" className="settings__cancel" onClick={cancel}>Cancel</button>
        {/* what is shown may be kept from an earlier visit: it is not in force until Save */}
        {unsaved.held && <span className="settings__unsaved" role="status">Not saved yet</span>}
      </div>
    </div>
  )
}
