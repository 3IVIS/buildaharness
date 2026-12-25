import type { AssistantConfig } from './config.js'
import { CONFIG_KEYS } from './config.js'
import { SettingError } from '@buildaharness/runtime'
import { redactUrlCredentials } from '@buildaharness/runtime'
import { SETTINGS, envOverridesFrom, envVarFor } from './config-keys.js'

/**
 * Pure logic backing cli.ts's /config command family — split out so it's unit-testable in
 * isolation, the same way error-classifier.ts and node-display-names.ts are split out of
 * cli.ts for the same reason. cli.ts itself stays thin glue (readline dispatch, ConfigStore
 * I/O, rebuilding the assistant) on top of these functions.
 */

export { CONFIG_KEYS }
export { findInvalidNumericSettings, SECRET_CONFIG_KEYS } from './config-keys.js'

/** Which env var, if any, can pin a given key — shown next to a value in /config's listing when that var is set. */
export const ENV_VAR_FOR_CONFIG_KEY: Partial<Record<keyof AssistantConfig, string>> = envVarFor('cli')

export function isConfigKey(key: string): key is keyof AssistantConfig {
  return (CONFIG_KEYS as readonly string[]).includes(key)
}

/**
 * Builds the `overrides` argument for resolveConfig() from process.env — only includes a key
 * when its env var is actually set, so an absent env var can never shadow a persisted config
 * value with a falsy default.
 */
export function envOverridesFromProcessEnv(env: NodeJS.ProcessEnv): Partial<AssistantConfig> {
  return envOverridesFrom(env, 'cli')
}

/** Thrown by parseConfigValue on a value that doesn't fit the target key's type — cli.ts reports .message and leaves the config unchanged. */
export { SettingError as ConfigValueParseError }

/** Parses a raw `/config set <key> <value>` string into the type AssistantConfig[key] expects. */
export function parseConfigValue(key: keyof AssistantConfig, raw: string): unknown {
  return SETTINGS.parse(key, raw)
}

/** Renders /config's full listing as a single multi-line string — cli.ts just console.logs the result. */
export function formatConfigListing(config: AssistantConfig, overriddenKeys: ReadonlySet<keyof AssistantConfig>): string {
  return SETTINGS.format(config, overriddenKeys)
}

export { redactUrlCredentials }
