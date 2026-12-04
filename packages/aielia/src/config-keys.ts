import { choiceOrDefault, formatChoices, formatSwitchMap, parseSettingList, settingsEnvView, type EnvKeySpec as SharedEnvKeySpec, type EnvSurface as SharedEnvSurface, type SettingDef, type SettingEnvContext, type SettingsRule } from '@buildaharness/runtime'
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
import tableDesign from './config-table.design.json'

/**
 * Aielia's settings as one table (the shared `defineSettings` does the reading, parsing and listing). Per key: type,
 * default, which variable pins it on each surface (the CLI reads `process.env`, ASSISTANT_*; the web and desktop builds
 * read Vite's `import.meta.env`, VITE_ASSISTANT_*) and how a raw value becomes the config value. A new setting is one
 * entry in `config-table.design.json`, in the order the settings views list them, plus its field on AssistantConfig (and an entry in
 * `HOOKS` below when it needs code). Pure: no node:* and no DOM
 * imports.
 */

export type EnvSurface = SharedEnvSurface

/** `vite` may name a runtime variable that is not in `import.meta.env` (the desktop reads ASSISTANT_LLM_BACKEND through a Tauri command): `viteDisplayOnly`, shown next to a read-only field, never read from the build. */
export type EnvKeySpec = SharedEnvKeySpec<AssistantConfig>

/** An unrecognised value (a typo included) falls back to 'proxy', never to some other valid-looking backend. */
export const normalizeLlmBackend: (raw: string) => NonNullable<AssistantConfig['llmBackend']> = choiceOrDefault(['claude-cli', 'anthropic', 'openai', 'openrouter', 'deepseek', 'proxy'] as const, 'proxy')

/** Comma-separated hostname list, trimmed, empties dropped (shellNetworkAllowlist). */
export const parseShellNetworkAllowlist: (raw: string) => string[] = parseSettingList

export { formatChoices }

/** A mode's own normaliser, which warns about and defaults an unrecognised value, naming the variable. */
const mode =
  (normalize: (raw: string, envName: string) => unknown) =>
  (raw: string, { name }: SettingEnvContext): unknown =>
    normalize(raw, name)

const formatLayers = (value: unknown): string => formatSwitchMap(value, '(defaults; see /layers)')

/**
 * The table as data, in the shape of a design's `settings` and `config` sections (`config-table.design.json`, which the app generator
 * writes a typed table from and the proof in packages/proofs holds equal to this file's exports). Everything that is not a function is
 * there: type, default, choices, the variable on each surface, secret, help, the read-only message. The functions a design calls `hooks`
 * (`from_env`, `format`) and the one help text that lives with its flag (`planMode`) are below.
 */
interface SettingData {
  type: SettingDef['type']
  default?: unknown
  choices?: readonly string[]
  choices_error?: string
  integer?: boolean
  secret?: boolean
  env?: string
  build_env?: string
  build_env_display_only?: boolean
  read_only?: string
  help?: string
  hooks?: readonly ('from_env' | 'format')[]
}

type DataKeys = keyof typeof tableDesign.settings
/** Fails to compile when the data and `AssistantConfig` name different keys, in either direction. */
const KEYS_MATCH: [keyof AssistantConfig] extends [DataKeys] ? ([DataKeys] extends [keyof AssistantConfig] ? true : never) : never = true
void KEYS_MATCH

/** The code the data's `hooks` stand for: how a raw environment value becomes the config value, and how a set value is shown. */
const HOOKS: Record<string, Pick<SettingDef, 'fromEnv' | 'format' | 'help'>> = {
  llmBackend: { fromEnv: normalizeLlmBackend },
  proxyUrl: { format: (value) => redactUrlCredentials(String(value)) },
  // 'string', not 'enum': `/config set webBackend` has never checked the word; only the build variable does.
  webBackend: {
    fromEnv: (raw, { name, warn }) => {
      if (raw === 'proxy' || raw === 'direct') return raw
      warn(`Unrecognized ${name} "${raw}" — ignoring, falling back to the default.`)
      return undefined
    },
  },
  emailProvider: { fromEnv: (raw) => (raw === 'smtp' ? 'smtp' : 'resend') },
  memoryWriteMode: {
    fromEnv: (raw, { name, warn }) => {
      const resolved = resolveMemoryWriteMode(raw)
      // Warn-and-default like every other mode flag: an unrecognised value must be visible, not silently a different mode.
      if (!(MEMORY_WRITE_MODES as readonly string[]).includes(raw)) warn(`${name}="${raw}" is not one of ${MEMORY_WRITE_MODES.join('/')}; using "${resolved}".`)
      return resolved
    },
  },
  oneLoopMode: { fromEnv: mode(normalizeOneLoopMode) },
  askMode: { fromEnv: mode(normalizeAskMode) },
  planMode: { fromEnv: mode(normalizePlanMode), help: PLAN_MODE_HELP },
  ambiguityGuardMode: { fromEnv: mode(normalizeAmbiguityGuardMode) },
  tuiMode: { fromEnv: mode(normalizeTuiMode) },
  updateCheck: { fromEnv: mode(normalizeUpdateCheckMode) },
  goalGraphMode: { fromEnv: mode(normalizeGoalGraphMode) },
  planGraphMode: { fromEnv: mode(normalizePlanGraphMode) },
  layerPolicyMode: { fromEnv: mode(normalizeLayerPolicyMode) },
  goalGraphSuggestMode: { fromEnv: mode(normalizeGoalGraphSuggestMode) },
  layers: { format: formatLayers },
}

function settingDef(key: string, d: SettingData): SettingDef {
  const hooks = HOOKS[key] ?? {}
  const declared = new Set<string>(d.hooks ?? [])
  const missing = (['from_env', 'format'] as const).filter((h) => declared.has(h) !== Boolean(h === 'from_env' ? hooks.fromEnv : hooks.format))
  if (missing.length) throw new Error(`config-table.design.json and the hooks of config-keys.ts disagree about ${key}: ${missing.join(', ')}`)
  return {
    type: d.type,
    ...(d.choices ? { choices: d.choices } : {}),
    ...(d.choices_error ? { choicesError: d.choices_error } : {}),
    ...(d.default !== undefined ? { default: d.default } : {}),
    ...(d.integer ? { integer: true } : {}),
    ...(d.secret ? { secret: true } : {}),
    ...(d.env ? { env: d.env } : {}),
    ...(d.build_env ? { buildEnv: d.build_env } : {}),
    ...(d.build_env_display_only ? { buildEnvDisplayOnly: true } : {}),
    ...(d.read_only ? { readOnly: d.read_only } : {}),
    ...(d.help ? { help: d.help } : {}),
    ...(hooks.fromEnv ? { fromEnv: hooks.fromEnv } : {}),
    ...(hooks.format ? { format: hooks.format } : {}),
    ...(hooks.help ? { help: hooks.help } : {}),
  }
}

const TABLE = Object.fromEntries(Object.entries(tableDesign.settings as Record<string, SettingData>).map(([key, d]) => [key, settingDef(key, d)])) as Record<keyof AssistantConfig, SettingDef>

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

const VIEW = settingsEnvView<AssistantConfig>(TABLE, RULES)

export const SETTINGS = VIEW.settings

/** Never printed in full: /config shows these masked regardless of value. */
export const SECRET_CONFIG_KEYS: ReadonlySet<keyof AssistantConfig> = VIEW.secretKeys

/** The settings that an environment variable can pin, and their names per surface. */
export const ENV_KEYS: readonly EnvKeySpec[] = VIEW.envKeys

/** The variable that can pin `key` on `surface`, for showing next to a value or a read-only field. */
export const envVarFor = VIEW.envVarFor

/**
 * Builds the `overrides` argument for resolveConfig() from one surface's environment, only including a key whose
 * variable is actually set, so an absent variable never shadows a persisted value. "Set" differs by surface on
 * purpose: the CLI treats any defined value (even empty) as set; a Vite build defines every VITE_ var as an empty
 * string when it is unset, so there an empty value means unset.
 */
export function envOverridesFrom(env: Readonly<Record<string, string | undefined>>, surface: EnvSurface): Partial<AssistantConfig> {
  return VIEW.envOverridesFrom(env, surface)
}

/** Keys whose values are a fixed set of words, for the strict /config set parser (and any picker). Keys with their own wording for a bad value are left out. */
export const ENUM_CHOICES: Partial<Record<keyof AssistantConfig, readonly string[]>> = VIEW.enumChoices

/** Plain-words explanations of settings whose values do not explain themselves. */
export const CONFIG_KEY_HELP: Partial<Record<keyof AssistantConfig, string>> = VIEW.keyHelp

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
  return VIEW.findInvalidNumeric(config, surface, keys)
}
