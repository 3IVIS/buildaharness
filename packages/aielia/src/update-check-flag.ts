/**
 * Pure logic backing the passive update check's opt-out (`ASSISTANT_UPDATE_CHECK` /
 * `/config set updateCheck`) — same shape as tui-mode-flag.ts/one-loop-flag.ts. 'enabled' is the
 * default; 'disabled' silences only the *passive* background check — the explicit
 * `aielia update` command still works either way.
 */
import { MODE_FEATURES } from './mode-switch-table.js'
import { modeFromEnv } from './mode-from-env.js'

export type UpdateCheckMode = 'enabled' | 'disabled'

export const DEFAULT_UPDATE_CHECK_MODE: UpdateCheckMode = 'enabled'

/** An unset/empty value falls back silently; an unrecognized one falls back with a warning naming `varName`. */
export function normalizeUpdateCheckMode(raw: string | undefined, varName = 'ASSISTANT_UPDATE_CHECK'): UpdateCheckMode {
  return modeFromEnv<UpdateCheckMode>(MODE_FEATURES.updateCheckMode, raw, varName)
}

export function resolveUpdateCheckMode(env: NodeJS.ProcessEnv): UpdateCheckMode {
  return normalizeUpdateCheckMode(env.ASSISTANT_UPDATE_CHECK)
}
