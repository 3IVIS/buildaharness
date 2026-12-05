// The readers of a mode-valued switch: the word a variable holds, the value of an environment, and the on/off test. One definition (a
// `mode` feature) gives all three, so an app's `*-flag` module is one line per switch. Shared part (parts.mode_flag).
import { resolveFeatures, type FeatureDef } from './features'

type EnvLike = Readonly<Record<string, string | undefined>>

/**
 * The word a mode variable holds, read through the `features` rule: unset or empty is the default; a word that is not one of the choices
 * (an exact match, no trimming) warns once on stderr and reads as the default. `varName` is only the name the warning uses.
 */
export function modeFromEnv<T extends string>(def: FeatureDef, raw: string | undefined, varName: string = def.env ?? def.id): T {
  const choices = def.choices ?? []
  const fallback = def.default as T
  if (raw === undefined || raw === '') return fallback
  const state = raw === raw.trim() ? resolveFeatures([def], {}, { [def.env!]: raw })[0] : undefined
  if (state && state.source === 'pinned') return state.value as T
  const list = choices.map((c) => `"${c}"`)
  const words = list.length > 1 ? `${list.slice(0, -1).join(', ')} or ${list[list.length - 1]}` : list.join('')
  console.error(`[warning] ${varName}="${raw}" is not ${words} — using the default (${fallback}).`)
  return fallback
}

export interface ModeReaders<T extends string> {
  /** The value when nothing is set. */
  default: T
  /** The word a variable holds; `varName` is the name a warning uses (default the definition's own variable). */
  normalize(raw: string | undefined, varName?: string): T
  /** The value of an environment object (the definition's variable). */
  resolve(env: EnvLike): T
  /** Whether the mode is `enabled`; an undefined mode counts as the default. */
  enabled(mode: T | undefined): boolean
}

/** The readers of one mode definition. */
export function modeReaders<T extends string>(def: FeatureDef): ModeReaders<T> {
  const normalize = (raw: string | undefined, varName?: string): T => modeFromEnv<T>(def, raw, varName)
  return {
    default: def.default as T,
    normalize,
    resolve: (env) => normalize(env[def.env ?? def.id]),
    enabled: (mode) => (mode ?? (def.default as T)) === 'enabled',
  }
}

/** A reader that gives the word when it is one of `choices` and `fallback` for anything else (a typo never reads as some other valid-looking choice). */
export function choiceOrDefault<T extends string>(choices: readonly T[], fallback: T): (raw: string) => T {
  return (raw) => ((choices as readonly string[]).includes(raw) ? (raw as T) : fallback)
}

/** A saved map of switches as one line, `id=on id=off` in the map's order, or `empty` when nothing differs from the defaults. */
export function formatSwitchMap(value: unknown, empty: string): string {
  const changed = Object.entries((value ?? {}) as Record<string, boolean>)
  return changed.length === 0 ? empty : changed.map(([id, on]) => `${id}=${on ? 'on' : 'off'}`).join(' ')
}
