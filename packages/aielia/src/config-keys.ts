import { LAYER_POLICY_MODES } from '@buildaharness/harness'
import { defineSettings, formatChoices, parseSettingList, type SettingDef, type SettingEnvContext, type SettingSurface, type SettingsRule } from '@buildaharness/runtime'
import type { AssistantConfig } from './config.js'
import { MEMORY_WRITE_MODES, resolveMemoryWriteMode } from './memory-governance.js'
import { normalizeOneLoopMode } from './one-loop-flag.js'
import { normalizeAskMode } from './ask-mode-flag.js'
import { normalizeAmbiguityGuardMode } from './ambiguity-guard-flag.js'
import { normalizePlanMode, PLAN_MODE_HELP } from './plan-mode-flag.js'
import { normalizeTuiMode } from './tui-mode-flag.js'
import { normalizeUpdateCheckMode } from './update-check-flag.js'
import { normalizeGoalGraphMode } from './goal-graph-flag.js'
import { normalizePlanGraphMode } from './plan-graph-flag.js'
import { normalizeLayerPolicyMode } from './layer-policy-flag.js'
import { normalizeGoalGraphSuggestMode } from './goal-graph-suggest-flag.js'
import { redactUrlCredentials } from './redact-url.js'

/**
 * Aielia's settings as one table (the shared `defineSettings` does the reading, parsing and listing). Per key: type,
 * default, which variable pins it on each surface (the CLI reads `process.env`, ASSISTANT_*; the web and desktop builds
 * read Vite's `import.meta.env`, VITE_ASSISTANT_*) and how a raw value becomes the config value. A new setting is one
 * entry here, in the order the settings views list them, plus its field on AssistantConfig. Pure: no node:* and no DOM
 * imports.
 */

export type EnvSurface = 'cli' | 'vite'

export interface EnvKeySpec {
  key: keyof AssistantConfig
  /** The variable the CLI reads. Absent when the key has no CLI env var. */
  cli?: string
  /** The build-time variable the web and desktop builds read. Absent when the key cannot be pinned there. */
  vite?: string
  /** `vite` names a runtime variable that is not in `import.meta.env` (the desktop reads ASSISTANT_LLM_BACKEND through a Tauri command): shown next to a read-only field, never read from the build. */
  viteDisplayOnly?: boolean
}

/** An unrecognised value (a typo included) falls back to 'proxy', never to some other valid-looking backend. */
export function normalizeLlmBackend(raw: string): NonNullable<AssistantConfig['llmBackend']> {
  switch (raw) {
    case 'claude-cli':
    case 'anthropic':
    case 'openai':
    case 'openrouter':
    case 'deepseek':
      return raw
    default:
      return 'proxy'
  }
}

/** Comma-separated hostname list, trimmed, empties dropped (shellNetworkAllowlist). */
export const parseShellNetworkAllowlist: (raw: string) => string[] = parseSettingList

export { formatChoices }

const LLM_BACKENDS = ['proxy', 'claude-cli', 'anthropic', 'openai', 'openrouter', 'deepseek'] as const
const ENABLED_DISABLED = ['enabled', 'disabled'] as const

/** A mode's own normaliser, which warns about and defaults an unrecognised value, naming the variable. */
const mode =
  (normalize: (raw: string, envName: string) => unknown) =>
  (raw: string, { name }: SettingEnvContext): unknown =>
    normalize(raw, name)

function formatLayers(value: unknown): string {
  const changed = Object.entries((value ?? {}) as Record<string, boolean>)
  return changed.length === 0 ? '(defaults; see /layers)' : changed.map(([id, on]) => `${id}=${on ? 'on' : 'off'}`).join(' ')
}

const TABLE: Record<keyof AssistantConfig, SettingDef> = {
  llmBackend: {
    type: 'enum',
    choices: LLM_BACKENDS,
    choicesError: 'llmBackend must be one of "proxy", "claude-cli", "anthropic", "openai", "openrouter", "deepseek"',
    default: 'proxy',
    env: 'ASSISTANT_LLM_BACKEND',
    buildEnv: 'ASSISTANT_LLM_BACKEND',
    buildEnvDisplayOnly: true,
    fromEnv: normalizeLlmBackend,
  },
  proxyUrl: {
    type: 'string',
    default: 'http://localhost:8787',
    env: 'ASSISTANT_PROXY_URL',
    buildEnv: 'VITE_ASSISTANT_PROXY_URL',
    format: (value) => redactUrlCredentials(String(value)),
  },
  authToken: { type: 'string', default: '', secret: true, env: 'ASSISTANT_PROXY_TOKEN', buildEnv: 'VITE_ASSISTANT_PROXY_TOKEN' },
  apiKey: { type: 'string', secret: true, env: 'ASSISTANT_API_KEY' },
  model: { type: 'string', env: 'ASSISTANT_MODEL', buildEnv: 'VITE_ASSISTANT_MODEL' },
  enableWeb: { type: 'boolean', default: false, env: 'ASSISTANT_ENABLE_WEB', buildEnv: 'VITE_ASSISTANT_ENABLE_WEB' },
  braveApiKey: { type: 'string', secret: true, env: 'BRAVE_SEARCH_API_KEY' },
  // 'string', not 'enum': `/config set webBackend` has never checked the word; only the build variable does.
  webBackend: {
    type: 'string',
    default: 'direct',
    buildEnv: 'VITE_ASSISTANT_WEB_BACKEND',
    fromEnv: (raw, { name, warn }) => {
      if (raw === 'proxy' || raw === 'direct') return raw
      warn(`Unrecognized ${name} "${raw}" — ignoring, falling back to the default.`)
      return undefined
    },
  },
  enableShell: { type: 'boolean', default: false, env: 'ASSISTANT_ENABLE_SHELL' },
  shellTimeoutMs: { type: 'positive', env: 'ASSISTANT_SHELL_TIMEOUT_MS' },
  shellNetworkAllowlist: { type: 'list', env: 'ASSISTANT_SHELL_NETWORK_ALLOWLIST' },
  workspaceRoot: { type: 'string', env: 'ASSISTANT_WORKSPACE_DIR' },
  enableEmail: { type: 'boolean', default: false, env: 'ASSISTANT_ENABLE_EMAIL' },
  emailProvider: {
    type: 'enum',
    choices: ['resend', 'smtp'],
    choicesError: 'emailProvider must be "resend" or "smtp"',
    env: 'ASSISTANT_EMAIL_PROVIDER',
    fromEnv: (raw) => (raw === 'smtp' ? 'smtp' : 'resend'),
  },
  emailFrom: { type: 'string', env: 'ASSISTANT_EMAIL_FROM' },
  resendApiKey: { type: 'string', secret: true, env: 'ASSISTANT_RESEND_API_KEY' },
  smtpHost: { type: 'string', env: 'ASSISTANT_SMTP_HOST' },
  smtpPort: { type: 'positive', integer: true, env: 'ASSISTANT_SMTP_PORT' },
  smtpUser: { type: 'string', env: 'ASSISTANT_SMTP_USER' },
  smtpPass: { type: 'string', secret: true, env: 'ASSISTANT_SMTP_PASS' },
  dangerouslySkipPermissions: { type: 'boolean', default: false, env: 'ASSISTANT_DANGEROUSLY_SKIP_PERMISSIONS' },
  sessionCostLimitUsd: { type: 'positive', env: 'ASSISTANT_SESSION_COST_LIMIT_USD' },
  sessionCallLimit: { type: 'positive', integer: true, env: 'ASSISTANT_SESSION_CALL_LIMIT' },
  memoryBudgetChars: { type: 'positive', integer: true, env: 'ASSISTANT_MEMORY_BUDGET_CHARS' },
  memoryWriteMode: {
    type: 'enum',
    choices: MEMORY_WRITE_MODES,
    env: 'ASSISTANT_MEMORY_WRITE_MODE',
    buildEnv: 'VITE_ASSISTANT_MEMORY_WRITE_MODE',
    fromEnv: (raw, { name, warn }) => {
      const resolved = resolveMemoryWriteMode(raw)
      // Warn-and-default like every other mode flag: an unrecognised value must be visible, not silently a different mode.
      if (!(MEMORY_WRITE_MODES as readonly string[]).includes(raw)) warn(`${name}="${raw}" is not one of ${MEMORY_WRITE_MODES.join('/')}; using "${resolved}".`)
      return resolved
    },
  },
  oneLoopMode: { type: 'enum', choices: ENABLED_DISABLED, env: 'ASSISTANT_ONE_LOOP', buildEnv: 'VITE_ASSISTANT_ONE_LOOP', fromEnv: mode(normalizeOneLoopMode) },
  askMode: { type: 'enum', choices: ENABLED_DISABLED, env: 'ASSISTANT_ASK_MODE', buildEnv: 'VITE_ASSISTANT_ASK_MODE', fromEnv: mode(normalizeAskMode) },
  planMode: { type: 'enum', choices: ['gated', 'legacy'], env: 'ASSISTANT_PLAN_MODE', buildEnv: 'VITE_ASSISTANT_PLAN_MODE', fromEnv: mode(normalizePlanMode), help: PLAN_MODE_HELP },
  ambiguityGuardMode: { type: 'enum', choices: ENABLED_DISABLED, env: 'ASSISTANT_AMBIGUITY_GUARD', fromEnv: mode(normalizeAmbiguityGuardMode) },
  tuiMode: { type: 'enum', choices: ENABLED_DISABLED, env: 'ASSISTANT_TUI', fromEnv: mode(normalizeTuiMode) },
  updateCheck: { type: 'enum', choices: ENABLED_DISABLED, env: 'ASSISTANT_UPDATE_CHECK', fromEnv: mode(normalizeUpdateCheckMode) },
  theme: { type: 'enum', choices: ['system', 'dark', 'light'] },
  activeProject: { type: 'string', env: 'ASSISTANT_ACTIVE_PROJECT' },
  goalGraphMode: { type: 'enum', choices: ENABLED_DISABLED, env: 'ASSISTANT_GOAL_GRAPH', buildEnv: 'VITE_ASSISTANT_GOAL_GRAPH', fromEnv: mode(normalizeGoalGraphMode) },
  planGraphMode: { type: 'enum', choices: ENABLED_DISABLED, env: 'ASSISTANT_PLAN_GRAPH', buildEnv: 'VITE_ASSISTANT_PLAN_GRAPH', fromEnv: mode(normalizePlanGraphMode) },
  instructionFragmentsPath: { type: 'string', env: 'ASSISTANT_INSTRUCTION_FRAGMENTS' },
  layerPolicyMode: { type: 'enum', choices: LAYER_POLICY_MODES, env: 'ASSISTANT_LAYER_POLICY', buildEnv: 'VITE_ASSISTANT_LAYER_POLICY', fromEnv: mode(normalizeLayerPolicyMode) },
  goalGraphSuggestMode: { type: 'enum', choices: ENABLED_DISABLED, env: 'ASSISTANT_GOAL_GRAPH_SUGGEST', buildEnv: 'VITE_ASSISTANT_GOAL_GRAPH_SUGGEST', fromEnv: mode(normalizeGoalGraphSuggestMode) },
  layers: {
    type: 'json',
    readOnly: 'layers is edited with /layers (e.g. /layers off decomposition_reframe), not /config set',
    format: formatLayers,
  },
}

const DIRECT_API_BACKENDS: ReadonlySet<AssistantConfig['llmBackend']> = new Set(['anthropic', 'openai', 'openrouter', 'deepseek'])

/** Combinations that cannot work, checked in order against the configuration a patch would give. */
const RULES: SettingsRule<AssistantConfig>[] = [
  (c) => (c.enableWeb && !c.braveApiKey ? 'enableWeb requires braveApiKey to be set (Brave Search is the only backend).' : undefined),
  (c) => (DIRECT_API_BACKENDS.has(c.llmBackend) && !c.apiKey ? `llmBackend "${c.llmBackend}" requires apiKey to be set.` : undefined),
  (c) => {
    if (!c.enableEmail) return undefined
    if (!c.emailFrom) return 'enableEmail requires emailFrom (the sender address) to be set.'
    if (c.emailProvider === 'resend' && !c.resendApiKey) return 'emailProvider "resend" requires resendApiKey to be set.'
    if (c.emailProvider === 'smtp' && (!c.smtpHost || !c.smtpPort)) return 'emailProvider "smtp" requires smtpHost and smtpPort to be set.'
    if (!c.emailProvider) return 'enableEmail requires emailProvider ("resend" or "smtp") to be set.'
    return undefined
  },
]

export const SETTINGS = defineSettings<AssistantConfig>(TABLE, RULES)

/** Never printed in full: /config shows these masked regardless of value. */
export const SECRET_CONFIG_KEYS: ReadonlySet<keyof AssistantConfig> = new Set(SETTINGS.keys.filter((key) => TABLE[key].secret))

/** The settings that an environment variable can pin, and their names per surface. */
export const ENV_KEYS: readonly EnvKeySpec[] = SETTINGS.keys
  .filter((key) => TABLE[key].env || TABLE[key].buildEnv)
  .map((key) => {
    const { env, buildEnv, buildEnvDisplayOnly } = TABLE[key]
    return { key, ...(env ? { cli: env } : {}), ...(buildEnv ? { vite: buildEnv } : {}), ...(buildEnvDisplayOnly ? { viteDisplayOnly: true } : {}) }
  })

/** The variable that can pin `key` on `surface`, for showing next to a value or a read-only field. */
export function envVarFor(surface: EnvSurface): Partial<Record<keyof AssistantConfig, string>> {
  const out: Partial<Record<keyof AssistantConfig, string>> = {}
  for (const spec of ENV_KEYS) {
    const name = surface === 'cli' ? spec.cli : spec.vite
    if (name) out[spec.key] = name
  }
  return out
}

const sharedSurface = (surface: EnvSurface): SettingSurface => (surface === 'cli' ? 'cli' : 'build')

/**
 * Builds the `overrides` argument for resolveConfig() from one surface's environment, only including a key whose
 * variable is actually set, so an absent variable never shadows a persisted value. "Set" differs by surface on
 * purpose: the CLI treats any defined value (even empty) as set; a Vite build defines every VITE_ var as an empty
 * string when it is unset, so there an empty value means unset.
 */
export function envOverridesFrom(env: Readonly<Record<string, string | undefined>>, surface: EnvSurface): Partial<AssistantConfig> {
  const { values, warnings } = SETTINGS.fromEnv(env, sharedSurface(surface))
  for (const warning of warnings) console.warn(warning)
  return values
}

/** Keys whose values are a fixed set of words, for the strict /config set parser (and any picker). Keys with their own wording for a bad value are left out. */
export const ENUM_CHOICES: Partial<Record<keyof AssistantConfig, readonly string[]>> = Object.fromEntries(
  SETTINGS.keys.filter((key) => TABLE[key].type === 'enum' && !TABLE[key].choicesError).map((key) => [key, TABLE[key].choices]),
)

/** Plain-words explanations of settings whose values do not explain themselves. */
export const CONFIG_KEY_HELP: Partial<Record<keyof AssistantConfig, string>> = Object.fromEntries(
  SETTINGS.keys.filter((key) => TABLE[key].help).map((key) => [key, TABLE[key].help]),
)

/** Numeric settings that must be positive, finite numbers, in the order problems are reported. */
export const POSITIVE_NUMERIC_KEYS = ['sessionCostLimitUsd', 'sessionCallLimit', 'shellTimeoutMs', 'memoryBudgetChars', 'smtpPort'] as const

/**
 * An environment variable is parsed with a bare `Number(...)` (and a settings file can be edited by hand), so a bad
 * value arrives as NaN or a string — and every `spent >= NaN` check is false, which silently turns a spending ceiling
 * OFF. Returns the problems found (empty when all are fine) so a surface can refuse to run unguarded.
 */
export function findInvalidNumericSettings(
  config: AssistantConfig,
  surface: EnvSurface = 'cli',
  keys: readonly (typeof POSITIVE_NUMERIC_KEYS)[number][] = POSITIVE_NUMERIC_KEYS,
): string[] {
  return SETTINGS.invalid(config, { surface: sharedSurface(surface), keys })
}
