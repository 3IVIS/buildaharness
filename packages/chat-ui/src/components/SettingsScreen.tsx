import { Hint } from './Hint'
import { useRef, useState } from 'react'
import {
  validateConfig,
  ConfigValidationError,
  CONFIG_KEYS,
  SETUP_GUIDES,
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
import { ANTHROPIC_DEFAULT_MODEL, OPENAI_DEFAULT_MODEL, OPENROUTER_DEFAULT_MODEL, DEEPSEEK_DEFAULT_MODEL, type TokenUsage } from '@buildaharness/runtime'
import { ENV_VAR_FOR_CONFIG_KEY } from '../browser-config'

const LAYER_GROUPS: readonly [LayerGroup, string][] = [
  ['escalation', 'Checks, on by default'],
  ['behaviour', 'Other behaviours, on by default'],
  ['opt_in', 'Off by default'],
  ['floor', 'Safety floor'],
]

const BACKEND_LABEL: Record<AssistantConfig['llmBackend'], string> = {
  proxy: 'Self-hosted proxy',
  'claude-cli': "Claude CLI (this device's claude session)",
  anthropic: 'Claude API (direct)',
  openai: 'OpenAI API (direct)',
  openrouter: 'OpenRouter API (direct)',
  deepseek: 'DeepSeek API (direct)',
}

/** Shown as the model input's placeholder, not written into the form — an empty field still falls through to each backend's own hardcoded default (LLMClient/AnthropicLLMClient/OpenAICompatibleLLMClient). */
const MODEL_PLACEHOLDER: Record<AssistantConfig['llmBackend'], string> = {
  proxy: ANTHROPIC_DEFAULT_MODEL,
  'claude-cli': '(your Claude Code default)',
  anthropic: ANTHROPIC_DEFAULT_MODEL,
  openai: OPENAI_DEFAULT_MODEL,
  openrouter: OPENROUTER_DEFAULT_MODEL,
  deepseek: DEEPSEEK_DEFAULT_MODEL,
}

/** The three backends where the user pastes in their own provider key — see config.ts's AssistantConfig.apiKey doc comment for the trust-boundary tradeoff this implies. */
const DIRECT_API_BACKENDS: ReadonlySet<AssistantConfig['llmBackend']> = new Set(['anthropic', 'openai', 'openrouter', 'deepseek'])

/** Shell command timeout used when `shellTimeoutMs` is unset (matches the plan's documented 30 s default). */
const DEFAULT_SHELL_TIMEOUT_MS = 30_000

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
  /** Download this conversation as a Markdown file. */
  onExport?: () => void
  canExport?: boolean
}

function isPinned(overriddenKeys: ReadonlySet<keyof AssistantConfig>, key: keyof AssistantConfig): boolean {
  return overriddenKeys.has(key)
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


function usageTokens(u: TokenUsage): string {
  return `${u.inputTokens.toLocaleString()} in / ${u.outputTokens.toLocaleString()} out tokens`
}

function usageCost(u: TokenUsage): string {
  return u.costUsd !== undefined ? `~$${u.costUsd.toFixed(4)}` : '—'
}

/** Usage as a small table (tokens + estimated cost per row); the footnote and empty-state wording match formatCostSummary's so Settings and /cost never disagree. */
function UsageTable({ lastTurn, session, backend }: { lastTurn?: TokenUsage; session: TokenUsage; backend: AssistantConfig['llmBackend'] }): React.JSX.Element {
  if (!lastTurn && session.inputTokens === 0 && session.outputTokens === 0) {
    return <div className="settings__diagnostics-block">No usage yet this session.</div>
  }
  const rows: Array<[string, TokenUsage]> = []
  if (lastTurn) rows.push(['Last turn', lastTurn])
  rows.push(['This session', session])
  return (
    <>
      <table className="settings__usage-table">
        <thead>
          <tr><th scope="col">&nbsp;</th><th scope="col">Tokens</th><th scope="col">Cost</th></tr>
        </thead>
        <tbody>
          {rows.map(([label, u]) => (
            <tr key={label}>
              <th scope="row">{label}</th>
              <td>{usageTokens(u)}</td>
              <td>{usageCost(u)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {(backend === 'claude-cli' || session.costUsd !== undefined) && (
        <div className="settings__hint">
          {backend === 'claude-cli'
            ? 'Cost is real usage from your Claude Code session — may read $0 on a Pro/Max subscription.'
            : 'Cost is an approximate estimate from a static pricing table, not real billing data.'}
        </div>
      )}
    </>
  )
}

function HealthList({ checks }: { checks: DoctorCheck[] | null }): React.JSX.Element {
  if (!checks) return <div className="settings__diagnostics-block">Checking…</div>
  return (
    <ul className="settings__health-list">
      {checks.map((c) => (
        <li key={c.label} className={c.ok ? 'settings__health--ok' : 'settings__health--fail'}>
          <span className="settings__health-icon" aria-label={c.ok ? 'OK' : 'Failed'}>{c.ok ? '✓' : '✗'}</span>
          <span>{c.label}{!c.ok && c.detail ? ` — ${c.detail}` : ''}</span>
        </li>
      ))}
    </ul>
  )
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
}: Props): React.JSX.Element {
  const [form, setForm] = useState<AssistantConfig>(config)
  const [error, setError] = useState<string | null>(null)
  const errorRef = useRef<HTMLDivElement>(null)
  const [saving, setSaving] = useState(false)
  const [pickedWorkspace, setPickedWorkspace] = useState<string | null>(null)

  function set<K extends keyof AssistantConfig>(key: K, value: AssistantConfig[K]): void {
    setForm((prev) => ({ ...prev, [key]: value }))
  }

  function pinned(key: keyof AssistantConfig): boolean {
    return isPinned(overriddenKeys, key)
  }

  /** Stores a layer choice only when it differs from the layer's default, so "default" stays default if the default later changes. */
  function setLayer(id: string, on: boolean, defaultOn: boolean): void {
    setForm((prev) => {
      const layers = { ...(prev.layers ?? {}) }
      if (on === defaultOn) delete layers[id]
      else layers[id] = on
      return { ...prev, layers }
    })
  }

  async function handleSave(): Promise<void> {
    setError(null)

    // Only the keys that actually changed — pinned fields render disabled inputs above, so
    // form[key] never diverges from config[key] for those; this patch can never touch them.
    const patch: Partial<AssistantConfig> = {}
    for (const key of CONFIG_KEYS) {
      if (form[key] !== config[key]) Object.assign(patch, { [key]: form[key] })
    }

    // Validate what the user changed, not what the build shipped with. The hosted /chat build turns web
    // search on by default but has no Brave key, so validating the untouched web fields blocked every
    // unrelated save (e.g. picking a model) with an error that sat far below the Save button. The web
    // rule still applies the moment the edit touches web search or the Brave key.
    const touchesWeb = 'enableWeb' in patch || 'braveApiKey' in patch
    try {
      validateConfig(patch, touchesWeb ? config : { ...config, enableWeb: false })
    } catch (err) {
      setError(err instanceof ConfigValidationError ? err.message : 'Invalid settings.')
      // The form is long and Save sits in the footer: bring the message into view so a failed save is never silent.
      setTimeout(() => errorRef.current?.scrollIntoView?.({ block: 'center', behavior: 'smooth' }), 0)
      return
    }

    setSaving(true)
    try {
      await onSave(patch)
    } finally {
      setSaving(false)
    }
  }

  async function handlePickWorkspace(): Promise<void> {
    if (!onPickWorkspaceDirectory) return
    const path = await onPickWorkspaceDirectory()
    if (!path) return
    set('workspaceRoot', path)
    setPickedWorkspace(path)
  }

  // A running turn no longer locks the screen: it can be opened, edited and left, and Save is deferred until the turn ends.
  const disabled = saving

  return (
    <div className="settings">
      <div className="settings__header">
        <button type="button" className="settings__back" onClick={onCancel}>← Back</button>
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
              onChange={(e) => set('llmBackend', e.target.value as AssistantConfig['llmBackend'])}
            >
              <option value="proxy">{BACKEND_LABEL.proxy}</option>
              {/* claude-cli is never a pickable choice (browser or desktop) — it's selected only via ASSISTANT_LLM_BACKEND. Shown, pinned, so the select isn't blank when the env var set it. */}
              {form.llmBackend === 'claude-cli' && <option value="claude-cli">{BACKEND_LABEL['claude-cli']}</option>}
              <option value="anthropic">{BACKEND_LABEL.anthropic}</option>
              <option value="openai">{BACKEND_LABEL.openai}</option>
              <option value="openrouter">{BACKEND_LABEL.openrouter}</option>
              <option value="deepseek">{BACKEND_LABEL.deepseek}</option>
            </select>
          </FieldRow>

          {form.llmBackend === 'proxy' && (
            <>
              <FieldRow hint="The address of a model proxy you run yourself (a self-hosted @buildaharness/proxy)." label="Proxy URL" pinnedBy={pinned('proxyUrl') ? ENV_VAR_FOR_CONFIG_KEY.proxyUrl : undefined}>
                <input value={form.proxyUrl} disabled={disabled || pinned('proxyUrl')} onChange={(e) => set('proxyUrl', e.target.value)} />
              </FieldRow>
              <FieldRow hint="The access token your proxy asks for, if it asks for one." label="Auth token" pinnedBy={pinned('authToken') ? ENV_VAR_FOR_CONFIG_KEY.authToken : undefined}>
                <input type="password" value={form.authToken} disabled={disabled || pinned('authToken')} onChange={(e) => set('authToken', e.target.value)} />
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
                  onChange={(e) => set('apiKey', e.target.value || undefined)}
                />
              </FieldRow>
              {isDesktop ? (
                <p className="settings__info">
                  Stored in your OS keychain, not in the plaintext settings file.
                </p>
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
              onChange={(e) => set('model', e.target.value || undefined)}
            />
          </FieldRow>
        </section>

        <section className="settings__section">
          <h2>Web search</h2>
          <FieldRow hint="Lets Aielia search the web and read pages you point it to." label="Enable web search / fetch">
            <input type="checkbox" checked={form.enableWeb} disabled={disabled} onChange={(e) => set('enableWeb', e.target.checked)} />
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
                  onChange={(e) => set('braveApiKey', e.target.value || undefined)}
                />
              </FieldRow>
              <p className="settings__hint">
                Need a Brave key? Step-by-step guide, with a monthly spending limit:{' '}
                <a href={SETUP_GUIDES.braveSearch.url} target="_blank" rel="noopener noreferrer">{SETUP_GUIDES.braveSearch.label}</a>
              </p>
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
              : 'Each command asks for your approval before it runs, and again in a system dialog.'}
          </p>
          {form.enableShell && (
            <FieldRow hint="A command that runs longer than this is stopped." label="Timeout (milliseconds)">
              <input
                type="number"
                min={1}
                step={1000}
                value={form.shellTimeoutMs ?? DEFAULT_SHELL_TIMEOUT_MS}
                disabled={disabled}
                onChange={(e) => {
                  const n = Number(e.target.value)
                  set('shellTimeoutMs', e.target.value && Number.isFinite(n) && n > 0 ? n : undefined)
                }}
              />
              <span className="settings__hint-inline">
                {(form.shellTimeoutMs ?? DEFAULT_SHELL_TIMEOUT_MS) / 1000} s
                {form.shellTimeoutMs === undefined ? ' (default)' : ''}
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
              {isDesktop && ' The system dialog before a shell command stays.'}
            </p>
          )}
        </section>

        <section className="settings__section">
          <h2>Limits</h2>
          <FieldRow hint="Stops taking new messages once this session's estimated cost reaches the limit." label="Session cost limit (USD)">
            <input
              type="number"
              min={0}
              step={0.5}
              aria-label="Session cost limit (USD)"
              value={form.sessionCostLimitUsd ?? ''}
              disabled={disabled || pinned('sessionCostLimitUsd')}
              placeholder="no limit"
              onChange={(e) => {
                const n = Number(e.target.value)
                set('sessionCostLimitUsd', e.target.value && Number.isFinite(n) && n > 0 ? n : undefined)
              }}
            />
          </FieldRow>
          <FieldRow hint="Stops taking new messages after this many model calls in one session." label="Session call limit">
            <input
              type="number"
              min={1}
              step={1}
              aria-label="Session call limit"
              value={form.sessionCallLimit ?? ''}
              disabled={disabled || pinned('sessionCallLimit')}
              placeholder="no limit"
              onChange={(e) => {
                const n = Number(e.target.value)
                set('sessionCallLimit', e.target.value && Number.isInteger(n) && n > 0 ? n : undefined)
              }}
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

        {isDesktop && (
          <section className="settings__section">
            <h2>Workspace</h2>
            <FieldRow label="Directory">
              <div className="settings__workspace-row">
                <span className="settings__workspace-path">
                  {pickedWorkspace ?? (activeWorkspace ? (activeWorkspace.chosen ? activeWorkspace.root : undefined) : form.workspaceRoot) ?? '(using repo dev workspace)'}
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
          {LAYER_GROUPS.map(([group, title]) => {
            const layers = LAYER_SETTINGS.filter((l) => l.group === group && isToggleable(l))
            const layerEnv = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {}
            const isOn = (l: (typeof layers)[number]): boolean => form.layers?.[l.id] ?? l.defaultOn
            const needsAttention = layers.some(
              (l) => form.layers?.[l.id] !== undefined || layerPins.has(l.id) || unmetRequirements(l, form.layers, layerPins, layerEnv).length > 0,
            )
            return (
              <details key={group} className="settings__layer-group" open={needsAttention || undefined}>
                <summary>
                  {title} <span className="settings__pinned">({layers.filter(isOn).length} of {layers.length} on)</span>
                </summary>
                {layers.map((layer) => {
                  const isPinned = layerPins.has(layer.id)
                  const unmet = unmetRequirements(layer, form.layers, layerPins, layerEnv)
                  const followers = followersOf(layer)
                  return (
                    <div key={layer.id} className="settings__layer">
                      <label className="settings__layer-row">
                        <input
                          type="checkbox"
                          aria-label={layer.id}
                          checked={isOn(layer)}
                          disabled={disabled || isPinned}
                          onChange={(e) => setLayer(layer.id, e.target.checked, layer.defaultOn)}
                        />
                        <span className="settings__layer-name">{layer.id}</span>
                        {layer.caution ? <span className="settings__layer-flag" title="Read the caution under Details before switching this off"> ⚠</span> : null}
                        <span className="settings__layer-summary">{layer.summary}</span>
                        {isPinned ? <span className="settings__pinned"> (pinned by {layer.flag})</span> : null}
                      </label>
                      {unmet.length > 0 ? (
                        <div className="settings__layer-need">Needs {unmet.map((u) => u.id).join(', ')}, which is off, so this has no effect.</div>
                      ) : null}
                      <details className="settings__layer-more">
                        <summary>Details</summary>
                        <div>Cost: {layer.cost}. Evidence: {layer.evidence}.</div>
                        {layer.caution ? <div>Caution: {layer.caution}</div> : null}
                        {followers.length > 0 ? <div>Also controls: {followers.map((f) => f.id).join(', ')}.</div> : null}
                      </details>
                    </div>
                  )
                })}
              </details>
            )
          })}
        </section>

        <section className="settings__section">
          <h2>Diagnostics</h2>
          {appVersion && <p className="settings__info">Aielia {appVersion}</p>}
          <div className="settings__field-label">Session</div>
          <pre className="settings__diagnostics-block">{transcriptLength} message{transcriptLength === 1 ? '' : 's'} this session</pre>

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
              <ActionRow hint="Saves your messages and Aielia's replies from this conversation as a Markdown (.md) file." label="Conversation">
                <button type="button" onClick={onExport} disabled={!canExport}>Download this conversation (.md)</button>
              </ActionRow>
            )}
            {onDeleteAll && (
              <>
                <button type="button" className="settings__danger" onClick={onDeleteAll} disabled={disabled}>Delete all my data</button>
                <p className="settings__hint">Removes it all from this browser and reloads the page. Articles in Aielia Write are kept. This cannot be undone.</p>
              </>
            )}
          </section>
        )}

        {error && <div className="settings__error" role="alert" ref={errorRef}>{error}</div>}
        {busy && <p className="settings__info">Aielia is still replying. Changes are saved as soon as the reply finishes.</p>}
      </div>

      <div className="settings__footer">
        <button type="button" className="settings__save" onClick={() => void handleSave()} disabled={disabled}>
          {saving ? 'Saving…' : busy ? 'Save after reply' : 'Save'}
        </button>
        <button type="button" className="settings__cancel" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  )
}
