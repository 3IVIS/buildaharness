/**
 * Pure logic backing the passive update check's opt-out (`ASSISTANT_UPDATE_CHECK` /
 * `/config set updateCheck`) — same shape as tui-mode-flag.ts/one-loop-flag.ts. 'enabled' is the
 * default; 'disabled' silences only the *passive* background check — the explicit
 * `aielia update` command still works either way.
 */
import { modeReaders } from '@buildaharness/runtime'
import { MODE_FEATURES } from './mode-switch-table.js'

export type UpdateCheckMode = 'enabled' | 'disabled'

const READERS = modeReaders<UpdateCheckMode>(MODE_FEATURES.updateCheckMode)

export const DEFAULT_UPDATE_CHECK_MODE: UpdateCheckMode = READERS.default

/** An unset/empty value falls back silently; an unrecognized one falls back with a warning naming `varName`. */
export const normalizeUpdateCheckMode = READERS.normalize

export const resolveUpdateCheckMode = READERS.resolve
