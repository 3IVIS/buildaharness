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
  localizedLayers,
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
import { t } from '../messages/settings'
import { AVAILABLE_LANGUAGES, BETA_LANGUAGES, languageChoice, saveLanguageChoice, type LanguageChoice } from '../shared-ui/language'
import { languageInfo } from '@buildaharness/runtime/i18n'

const layerGroups = (): [LayerGroup, string][] => [
  ['escalation', t('groupEscalation')],
  ['behaviour', t('groupBehaviour')],
  ['opt_in', t('groupOptIn')],
  ['floor', t('groupFloor')],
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
        {pinnedBy ? <span className="settings__pinned"> ({t('pinnedBy', { by: pinnedBy })})</span> : null}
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
      {bad && <span className="settings__warning" role="alert">{integer ? t('wholeNumber') : t('decimalNumber')}</span>}
    </>
  )
}

/** A refused save in words about the fields on this screen, not the names the settings are stored under. */
function plainProblem(message: string): string {
  const backend = /^llmBackend "([^"]+)" requires (apiKey|model)/.exec(message)
  if (backend) {
    const name = BACKEND_LABEL[backend[1] as AssistantConfig['llmBackend']] ?? backend[1]
    return backend[2] === 'apiKey' ? t('needKey', { name: String(name) }) : t('needModel', { name: String(name) })
  }
  if (message.startsWith('enableWeb requires braveApiKey')) return t('needBraveKey')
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
          <tr><th scope="col">&nbsp;</th><th scope="col">{t('tokens')}</th><th scope="col">{t('cost')}</th></tr>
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
  if (!checks) return <div className="settings__diagnostics-block">{t('checking')}</div>
  return (
    <ul className="settings__health-list">
      {healthRowsView(checks).map((c) => (
        <li key={c.label} className={c.ok ? 'settings__health--ok' : 'settings__health--fail'}>
          <span className="settings__health-icon" aria-label={c.ok ? t('ok') : t('failed')}>{c.icon}</span>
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
          return err instanceof ConfigValidationError ? plainProblem(err.message) : t('invalid')
        }
      },
      fallbackMessage: t('invalid'),
      save: onSave,
      dispatch,
      // The form is long and Save sits in the footer: bring the message into view so a failed save is never silent.
      onInvalid: () => { setTimeout(() => errorRef.current?.scrollIntoView?.({ block: 'center', behavior: 'smooth' }), 0) },
    }).catch((error: unknown) => {
      console.error('[could not save the settings]', error)
      dispatch({ type: 'error', error: t('notApplied', { reason: startFailure(error) }) })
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
        <button type="button" className="settings__back" onClick={cancel}>← {t('back')}</button>
        <div className="settings__title">{t('title')}</div>
      </div>

      <div className="settings__body">
        <section className="settings__section">
          <h2>{t('provider')}</h2>
          <FieldRow hint={t('backendHint')} label={t('backendLabel')} pinnedBy={pinned('llmBackend') ? ENV_VAR_FOR_CONFIG_KEY.llmBackend : undefined}>
            <select
              aria-label={t('backendLabel')}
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
            <FieldRow hint={t('serverAddressHint')} label={t('serverAddressLabel')} pinnedBy={pinned('localUrl') ? ENV_VAR_FOR_CONFIG_KEY.localUrl : undefined}>
              <input aria-label={t('serverAddressLabel')} value={form.localUrl ?? ''} placeholder={LOCAL_SERVER_DEFAULT_URL} disabled={disabled || pinned('localUrl')} onChange={(e) => set('localUrl', e.target.value || undefined)} />
            </FieldRow>
          )}

          {form.llmBackend === 'proxy' && (
            <>
              <FieldRow hint={t('proxyUrlHint')} label={t('proxyUrlLabel')} pinnedBy={pinned('proxyUrl') ? ENV_VAR_FOR_CONFIG_KEY.proxyUrl : undefined}>
                <input value={form.proxyUrl} disabled={disabled || pinned('proxyUrl')} onChange={(e) => set('proxyUrl', e.target.value)} />
              </FieldRow>
              <FieldRow hint={t('authTokenHint')} label={t('authTokenLabel')} pinnedBy={pinned('authToken') ? ENV_VAR_FOR_CONFIG_KEY.authToken : undefined}>
                <input type="password" value={form.authToken} disabled={disabled || pinned('authToken')} onFocus={selectStored} onChange={(e) => set('authToken', editedSecret(form.authToken, e.target.value))} />
              </FieldRow>
            </>
          )}

          {DIRECT_API_BACKENDS.has(form.llmBackend) && (
            <>
              <FieldRow hint={t('apiKeyHint')} label={t('apiKeyLabel')} pinnedBy={pinned('apiKey') ? ENV_VAR_FOR_CONFIG_KEY.apiKey : undefined}>
                <input
                  type="password"
                  value={form.apiKey ?? ''}
                  disabled={disabled || pinned('apiKey')}
                  onFocus={selectStored}
                  onChange={(e) => set('apiKey', editedSecret(form.apiKey, e.target.value) || undefined)}
                />
              </FieldRow>
              {form.llmBackend === 'openrouter' && !pinned('apiKey') && !pinned('llmBackend') && (
                <OpenRouterConnect blocked={CONFIG_KEYS.some((k) => k !== 'apiKey' && k !== 'llmBackend' && !same(config[k], form[k])) ? t('saveFirst') : undefined} />
              )}
              {isDesktop ? (
                <p className="settings__info">
                  {t('keyInKeychain')}
                </p>
              ) : keyState !== 'off' ? (
                <p className="settings__info">{t('keyEncrypted')}</p>
              ) : (
                <p className="settings__warning">
                  {t('keyPlain', { provider: String(BACKEND_LABEL[form.llmBackend]) })}
                </p>
              )}
              {isDesktop && apiKeyMigrationNotice && (
                <p className="settings__info">
                  {t('keyMigrated')}
                </p>
              )}
            </>
          )}

          <FieldRow hint={t('modelHint')} label={t('modelLabel')} pinnedBy={pinned('model') ? ENV_VAR_FOR_CONFIG_KEY.model : undefined}>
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
          <h2>{t('webSearch')}</h2>
          <FieldRow hint={t('enableWebHint')} label={t('enableWebLabel')}>
            <input type="checkbox" checked={form.enableWeb} disabled={disabled} onChange={(e) => toggleWeb(e.target.checked)} />
          </FieldRow>
          {form.enableWeb && (
            <>
              {/* webBackend is ignored on desktop (App.tsx's createWebTools always keeps the Tauri
                  direct path there regardless of this field) — only worth surfacing in the browser
                  build, where it actually picks which HTTP path web_search/fetch_url take. */}
              {!isDesktop && (
                <FieldRow hint={t('webBackendHint')} label={t('webBackendLabel')}>
                  <select
                    aria-label={t('webBackendAria')}
                    value={form.webBackend}
                    disabled={disabled}
                    onChange={(e) => set('webBackend', e.target.value as AssistantConfig['webBackend'])}
                  >
                    <option value="direct">{t('webDirect')}</option>
                    <option value="proxy">{t('webProxy')}</option>
                  </select>
                </FieldRow>
              )}
              {!isDesktop && form.webBackend === 'direct' && (
                <p className="settings__warning">
                  {t('webDirectWarning')}
                </p>
              )}
              {!isDesktop && form.webBackend === 'proxy' && form.llmBackend !== 'proxy' && (
                <FieldRow hint={t('searchProxyHint')} label={t('searchProxyLabel')} pinnedBy={pinned('proxyUrl') ? ENV_VAR_FOR_CONFIG_KEY.proxyUrl : undefined}>
                  <input aria-label={t('searchProxyLabel')} value={form.proxyUrl} disabled={disabled || pinned('proxyUrl')} onChange={(e) => set('proxyUrl', e.target.value)} />
                </FieldRow>
              )}
              {!isDesktop && form.webBackend === 'proxy' && (
                <p className="settings__hint">
                  {t('webViaProxy', { address: form.proxyUrl || t('noProxy') })}
                </p>
              )}
              <FieldRow hint={t('braveKeyHint')} label={t('braveKeyLabel')}>
                <input
                  type="password"
                  value={form.braveApiKey ?? ''}
                  disabled={disabled}
                  onFocus={selectStored}
                  onChange={(e) => set('braveApiKey', editedSecret(form.braveApiKey, e.target.value) || undefined)}
                />
              </FieldRow>
              <p className="settings__hint">
                {t('braveGuide')}{' '}
                <a href={SETUP_GUIDES.braveSearch.url} target="_blank" rel="noopener noreferrer">{SETUP_GUIDES.braveSearch.label}</a>
              </p>
              <button type="button" className="settings__test" disabled={disabled || webCheck === 'running'} onClick={() => void testWeb()}>
                {webCheck === 'running' ? t('testing') : t('testWeb')}
              </button>
              {webCheck && webCheck !== 'running' && <p className={webCheck.ok ? 'settings__info' : 'settings__warning'} role="status">{webCheck.message}</p>}
            </>
          )}
        </section>

        {/* A browser tab cannot run commands, so the Shell controls only exist in the desktop app. */}
        {isDesktop && (
        <section className="settings__section">
          <h2>{t('shell')}</h2>
          <FieldRow hint={t('enableShellHint')} label={t('enableShellLabel')}>
            <input type="checkbox" checked={form.enableShell} disabled={disabled} onChange={(e) => set('enableShell', e.target.checked)} />
          </FieldRow>
          <p className="settings__info">
            {form.dangerouslySkipPermissions
              ? t('shellApprovalsOff')
              : t('shellApprovals')}
          </p>
          {form.enableShell && (
            <FieldRow hint={t('shellTimeoutHint')} label={t('shellTimeoutLabel')}>
              <input
                type="number"
                min={1}
                step={1000}
                value={form.shellTimeoutMs ?? DEFAULT_SHELL_TIMEOUT_MS}
                disabled={disabled}
                onChange={(e) => set('shellTimeoutMs', positiveNumberOrUndefined(e.target.value))}
              />
              <span className="settings__hint-inline">
                {t('seconds', { count: timeoutView(form.shellTimeoutMs, DEFAULT_SHELL_TIMEOUT_MS).seconds })}
                {timeoutView(form.shellTimeoutMs, DEFAULT_SHELL_TIMEOUT_MS).isDefault ? ` ${t('isDefault')}` : ''}
              </span>
            </FieldRow>
          )}
        </section>
        )}

        <section className="settings__section">
          <h2>{t('appearance')}</h2>
          <FieldRow hint={t('themeHint')} label={t('themeLabel')}>
            <select
              aria-label={t('themeLabel')}
              value={form.theme ?? 'system'}
              disabled={disabled}
              onChange={(e) => set('theme', e.target.value as NonNullable<AssistantConfig['theme']>)}
            >
              <option value="system">{t('themeSystem')}</option>
              <option value="dark">{t('themeDark')}</option>
              <option value="light">{t('themeLight')}</option>
            </select>
          </FieldRow>
          {AVAILABLE_LANGUAGES.length > 1 && (
            <FieldRow hint={t('languageHint')} label={t('languageLabel')}>
              {/* Applies at once: the page is loaded again in the chosen language, so it is not part of Save. */}
              <select aria-label={t('languageLabel')} value={languageChoice()} disabled={disabled} onChange={(e) => { saveLanguageChoice(e.target.value as LanguageChoice); window.location.reload() }}>
                <option value="auto">{t('languageAutomatic')}</option>
                {AVAILABLE_LANGUAGES.map((code) => <option key={code} value={code}>{languageInfo(code).name}{BETA_LANGUAGES.includes(code) ? ' (beta)' : ''}</option>)}
              </select>
            </FieldRow>
          )}
        </section>

        <section className="settings__section">
          <h2>{t('advanced')}</h2>
          <FieldRow hint={t('skipPermissionsHint')} label={t('skipPermissionsLabel')}>
            <input
              type="checkbox"
              checked={form.dangerouslySkipPermissions}
              disabled={disabled}
              onChange={(e) => set('dangerouslySkipPermissions', e.target.checked)}
            />
          </FieldRow>
          {form.dangerouslySkipPermissions && (
            <p className="settings__warning">
              {t('skipWarning')}
              {isDesktop && ` ${t('skipWarningDesktop')}`}
            </p>
          )}
        </section>

        <section className="settings__section">
          <h2>{t('limits')}</h2>
          <FieldRow hint={t('costLimitHint')} label={t('costLimitLabel')}>
            <NumberField
              label={t('costLimitLabel')}
              value={form.sessionCostLimitUsd}
              disabled={disabled || pinned('sessionCostLimitUsd')}
              placeholder={t('noLimit')}
              onChange={(v) => set('sessionCostLimitUsd', v)}
              onValid={(ok) => setBadNumbers((was) => ({ ...was, cost: !ok }))}
            />
          </FieldRow>
          <FieldRow hint={t('callLimitHint')} label={t('callLimitLabel')}>
            <NumberField
              label={t('callLimitLabel')}
              integer
              value={form.sessionCallLimit}
              disabled={disabled || pinned('sessionCallLimit')}
              placeholder={t('noLimit')}
              onChange={(v) => set('sessionCallLimit', v)}
              onValid={(ok) => setBadNumbers((was) => ({ ...was, calls: !ok }))}
            />
          </FieldRow>
          <p className="settings__info">{t('limitsInfo')}</p>
          <FieldRow hint={t('ambiguityHint')} label={t('ambiguityLabel')}>
            <select
              aria-label={t('ambiguityAria')}
              value={form.ambiguityGuardMode ?? 'default'}
              disabled={disabled || pinned('ambiguityGuardMode')}
              onChange={(e) => set('ambiguityGuardMode', e.target.value === 'default' ? undefined : (e.target.value as NonNullable<AssistantConfig['ambiguityGuardMode']>))}
            >
              <option value="default">{t('guardDefault')}</option>
              <option value="enabled">{t('guardOn')}</option>
              <option value="disabled">{t('guardOff')}</option>
            </select>
          </FieldRow>
        </section>

        <section className="settings__section">
          <h2>{t('plans')}</h2>
          <FieldRow label={t('planModeLabel')} pinnedBy={pinned('planMode') ? ENV_VAR_FOR_CONFIG_KEY.planMode : undefined}>
            <select
              aria-label={t('planModeLabel')}
              value={form.planMode ?? 'legacy'}
              disabled={disabled || pinned('planMode')}
              onChange={(e) => set('planMode', e.target.value as NonNullable<AssistantConfig['planMode']>)}
            >
              <option value="legacy">{t('planOff')}</option>
              <option value="gated">{t('planOn')}</option>
            </select>
          </FieldRow>
          <p className="settings__info">{PLAN_MODE_HELP}</p>
        </section>

        <section className="settings__section">
          <h2>{t('memoryEngineTitle')}</h2>
          <FieldRow label={t('memoryEngineLabel')} pinnedBy={pinned('memoryEngine') ? ENV_VAR_FOR_CONFIG_KEY.memoryEngine : undefined}>
            <select
              aria-label={t('memoryEngineLabel')}
              value={form.memoryEngine ?? 'classic'}
              disabled={disabled || pinned('memoryEngine')}
              onChange={(e) => set('memoryEngine', e.target.value as NonNullable<AssistantConfig['memoryEngine']>)}
            >
              <option value="classic">{t('engineClassic')}</option>
              <option value="package">{t('enginePackage')}</option>
            </select>
          </FieldRow>
          <p className="settings__info">{t('memoryEngineInfo')}</p>
        </section>

        {isDesktop && (
          <section className="settings__section">
            <h2>{t('workspace')}</h2>
            <FieldRow label={t('directoryLabel')}>
              <div className="settings__workspace-row">
                <span className="settings__workspace-path">
                  {breakAtSeparators(pickedWorkspace ?? (activeWorkspace ? (activeWorkspace.chosen ? activeWorkspace.root : `${activeWorkspace.root} ${t('isDefault')}`) : form.workspaceRoot) ?? t('defaultFolder'))}
                </span>
                <button type="button" onClick={handlePickWorkspace} disabled={disabled}>{t('choose')}</button>
              </div>
            </FieldRow>
          </section>
        )}

        <section className="settings__section">
          <h2>{t('layers')}</h2>
          <p className="settings__info">
            {t('layersInfo')}
          </p>
          {layerGroupViews({ groups: layerGroups(), layers: localizedLayers(), isToggleable, choices: form.layers, pins: layerPins, unmet: (l) => unmetRequirements(l, form.layers, layerPins, layerEnv), followers: followersOf }).map((group) => (
            <details key={group.group} className="settings__layer-group" open={group.needsAttention || undefined}>
              <summary>
                {group.title} <span className="settings__pinned">({t('onOfTotal', { on: group.on, total: group.total })})</span>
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
                      {row.caution ? <span className="settings__layer-flag" title={t('cautionTitle')}> ⚠</span> : null}
                      <span className="settings__layer-summary">{row.summary}</span>
                      {row.pinned ? <span className="settings__pinned"> ({t('pinnedBy', { by: String(row.pinnedBy) })})</span> : null}
                    </label>
                    {row.needs ? <div className="settings__layer-need">{row.needs}</div> : null}
                    <details className="settings__layer-more">
                      <summary>{t('details')}</summary>
                      <div>{row.cost}</div>
                      {row.caution ? <div>{t('caution', { text: row.caution })}</div> : null}
                      {row.controls ? <div>{row.controls}</div> : null}
                    </details>
                  </div>
                )
              })}
            </details>
          ))}
        </section>

        <section className="settings__section">
          <h2>{t('diagnostics')}</h2>
          {appVersion && <p className="settings__info">Aielia {appVersion}</p>}
          <div className="settings__field-label">{t('session')}</div>
          <pre className="settings__diagnostics-block">{sessionMessagesLine(transcriptLength)}</pre>

          <div className="settings__field-label">{t('memory')}</div>
          <pre className="settings__diagnostics-block">{memorySummary ? formatMemorySummary(memorySummary) : t('loading')}</pre>

          <div className="settings__field-label">{t('usage')}</div>
          <UsageTable lastTurn={lastTurnUsage} session={sessionUsage ?? { inputTokens: 0, outputTokens: 0 }} backend={config.llmBackend} />
          {spendCapLine && <div className="settings__hint">{t('spendCap', { line: spendCapLine })}</div>}

          <div className="settings__field-label">{t('health')}</div>
          <HealthList checks={healthChecks} />
        </section>

        {(onOpenMemory || onOpenGoals) && (
          <section className="settings__section">
            <h2>{t('memoryAndGoals')}</h2>
            {onOpenMemory && (
              <ActionRow hint={t('reviewMemoryHint')} label={t('memory')}>
                <button type="button" onClick={onOpenMemory}>{t('reviewMemory')}</button>
              </ActionRow>
            )}
            {onOpenGoals && (
              <ActionRow hint={t('reviewGoalsHint')} label={t('goals')}>
                <button type="button" onClick={onOpenGoals}>{t('reviewGoals')}</button>
              </ActionRow>
            )}
          </section>
        )}

        {(onExport || onDeleteAll) && (
          <section className="settings__section">
            <h2>{t('yourData')}</h2>
            {onDeleteAll && <p className="settings__info">{t('dataInfo')}</p>}
            {onExport && (
              <ActionRow hint={t('downloadHint')} label={t('conversation')}>
                <ExportMenu text={t('download')} choices={TEXT_CHOICES} disabled={!canExport} onExport={onExport} />
              </ActionRow>
            )}
            {onDeleteAll && (
              <>
                <DeleteAll className="settings__danger" label={t('deleteAll')} question={t('deleteAllQuestion')} busy={disabled} onDeleteAll={onDeleteAll} />
                <p className="settings__hint">{t('deleteAllInfo')}</p>
              </>
            )}
          </section>
        )}

        {children}

        {error && <div className="settings__error" role="alert" ref={errorRef}>{error}</div>}
        {busy && <p className="settings__info">{t('busy')}</p>}
      </div>

      <div className="settings__footer">
        {(badNumbers.cost || badNumbers.calls) && <span className="settings__warning">{badNumbers.cost && badNumbers.calls ? t('correctBoth') : badNumbers.cost ? t('correctCost') : t('correctCalls')}</span>}
        <button type="button" className="settings__save" onClick={() => void handleSave()} disabled={disabled || Boolean(badNumbers.cost || badNumbers.calls)}>
          {saveButtonLabel({ saving, busy })}
        </button>
        <button type="button" className="settings__cancel" onClick={cancel}>{t('cancel')}</button>
        {/* what is shown may be kept from an earlier visit: it is not in force until Save */}
        {unsaved.held && <span className="settings__unsaved" role="status">{t('unsaved')}</span>}
      </div>
    </div>
  )
}
