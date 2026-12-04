// The views of an app's settings table that surfaces need: which keys are secret, which variable pins each key on each surface, the
// environment of a surface read into config overrides, the fixed-word choices and the plain-words help, and the bad-number check.
// Everything is derived from the one table, so a new setting is one entry there. Shared part (parts.settings_env_view).
import { defineSettings, type SettingDef, type SettingSurface, type Settings } from './settings'

/** `cli` reads `process.env`; `vite` the variables a bundler fixes at build time (the shared settings call that surface `build`). */
export type EnvSurface = 'cli' | 'vite'

export interface EnvKeySpec<C> {
  key: keyof C
  /** The variable the CLI reads. Absent when the key has no CLI variable. */
  cli?: string
  /** The build-time variable. Absent when the key cannot be pinned there. */
  vite?: string
  /** `vite` names a runtime variable that is not in the build environment: shown next to a read-only field, never read from the build. */
  viteDisplayOnly?: boolean
}

export interface SettingsEnvView<C> {
  settings: Settings<C>
  /** Never printed in full. */
  secretKeys: ReadonlySet<keyof C>
  /** The keys a variable can pin, with their names per surface, in the table's order. */
  envKeys: readonly EnvKeySpec<C>[]
  /** The variable that can pin each key on `surface`, for showing next to a value. */
  envVarFor(surface: EnvSurface): Partial<Record<keyof C, string>>
  /**
   * The `overrides` argument for `resolve` from one surface's environment, only for a key whose variable is set, so an absent variable never
   * shadows a persisted value. A CLI counts any defined value (even empty) as set; a build defines every variable, empty when unset, so there
   * empty means unset. Warnings go to `warn` (default `console.warn`).
   */
  envOverridesFrom(env: Readonly<Record<string, string | undefined>>, surface: EnvSurface, warn?: (message: string) => void): Partial<C>
  /** Keys whose values are a fixed set of words, for a strict parser or a picker; a key with its own wording for a bad value is left out. */
  enumChoices: Partial<Record<keyof C, readonly string[]>>
  /** Plain-words explanations of settings whose values do not explain themselves. */
  keyHelp: Partial<Record<keyof C, string>>
  /** The positive-number settings that hold something else (a bad value makes every `spent >= NaN` check false, which switches a ceiling off). */
  findInvalidNumeric(config: C, surface?: EnvSurface, keys?: readonly (keyof C)[]): string[]
}

export const sharedSurface = (surface: EnvSurface): SettingSurface => (surface === 'cli' ? 'cli' : 'build')

/** Defines the settings of `table` (with `rules`) and derives every view from it. */
export function settingsEnvView<C extends object>(table: Record<keyof C, SettingDef>, rules: Parameters<typeof defineSettings<C>>[1] = []): SettingsEnvView<C> {
  const settings = defineSettings<C>(table, rules)
  const keys = settings.keys
  const envKeys: EnvKeySpec<C>[] = keys
    .filter((key) => table[key].env || table[key].buildEnv)
    .map((key) => {
      const { env, buildEnv, buildEnvDisplayOnly } = table[key]
      return { key, ...(env ? { cli: env } : {}), ...(buildEnv ? { vite: buildEnv } : {}), ...(buildEnvDisplayOnly ? { viteDisplayOnly: true } : {}) }
    })
  return {
    settings,
    secretKeys: new Set(keys.filter((key) => table[key].secret)),
    envKeys,
    envVarFor(surface) {
      const out: Partial<Record<keyof C, string>> = {}
      for (const spec of envKeys) {
        const name = surface === 'cli' ? spec.cli : spec.vite
        if (name) out[spec.key] = name
      }
      return out
    },
    envOverridesFrom(env, surface, warn = (message) => console.warn(message)) {
      const { values, warnings } = settings.fromEnv(env, sharedSurface(surface))
      for (const warning of warnings) warn(warning)
      return values
    },
    enumChoices: Object.fromEntries(keys.filter((key) => table[key].type === 'enum' && !table[key].choicesError).map((key) => [key, table[key].choices])) as Partial<Record<keyof C, readonly string[]>>,
    keyHelp: Object.fromEntries(keys.filter((key) => table[key].help).map((key) => [key, table[key].help])) as Partial<Record<keyof C, string>>,
    findInvalidNumeric: (config, surface = 'cli', numericKeys = keys) => settings.invalid(config, { surface: sharedSurface(surface), keys: numericKeys }),
  }
}
