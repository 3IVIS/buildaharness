/**
 * An app's settings as one table: per key its type, default, environment variable names and help. From the table come
 * the precedence rule (override > persisted > default), the reading of environment variables, the parsing of typed
 * values, the checks and a listing with secrets masked. No I/O: the environment is passed in, storage is a ConfigStore.
 */

export type SettingType = 'string' | 'number' | 'positive' | 'boolean' | 'enum' | 'list' | 'json'

/** `cli` reads the process environment, `build` the variables a bundler fixes at build time. */
export type SettingSurface = 'cli' | 'build'

export interface SettingEnvContext {
  /** The variable's name on this surface, for warnings. */
  name: string
  surface: SettingSurface
  warn(message: string): void
}

export interface SettingDef {
  type: SettingType
  default?: unknown
  /** The accepted words of an `enum`. */
  choices?: readonly string[]
  /** What `parse` says for a word outside `choices`, instead of naming them. */
  choicesError?: string
  /** `positive` only: a whole number. */
  integer?: boolean
  /** Never shown by `format`. */
  secret?: boolean
  /** The variable that can pin this setting from a command line. */
  env?: string
  /** The build-time variable that can pin it in a built app. */
  buildEnv?: string
  /** `buildEnv` only names the variable next to a read-only field; it is not read from the build environment. */
  buildEnvDisplayOnly?: boolean
  /** Replaces the type's own reading of an environment value. Return undefined to leave the setting unset. */
  fromEnv?(raw: string, context: SettingEnvContext): unknown
  /** `parse` always refuses this setting, with this message. */
  readOnly?: string
  /** How `format` shows a set, non-secret value. */
  format?(value: unknown): string
  help?: string
}

/** Where an app's settings are kept. */
export interface ConfigStore<C> {
  load(): Promise<Partial<C>>
  /** Merges the patch onto what is stored; a key set to undefined is removed. */
  save(patch: Partial<C>): Promise<void>
}

/** A refused value or combination of values; `message` is for the user. */
export class SettingError extends Error {}

/** A rule over a whole configuration: the problem, or undefined. */
export type SettingsRule<C> = (config: C) => string | undefined

export interface Settings<C> {
  /** In the table's order. */
  keys: (keyof C)[]
  /** Only variables that are set: a command line counts an empty one as set, a build does not. */
  fromEnv(env: Readonly<Record<string, string | undefined>>, surface: SettingSurface): { values: Partial<C>; warnings: string[] }
  /** override > persisted > default, key by key; unknown keys and undefined values are ignored. */
  resolve(persisted?: Partial<C>, overrides?: Partial<C>): { config: C; overridden: Set<keyof C> }
  /** A typed-in value. Throws SettingError. */
  parse(key: keyof C, raw: string): unknown
  /** The `positive` settings that are set to something else. */
  invalid(config: C, options?: { surface?: SettingSurface; keys?: readonly (keyof C)[] }): string[]
  /** Checks the configuration the patch would give. Throws SettingError for the first rule that refuses it. */
  validate(patch: Partial<C>, existing: C): void
  /** One line per setting, with secrets masked and pinned keys marked with their command-line variable. */
  format(config: C, overridden: ReadonlySet<keyof C>): string
}

/** `"a" or "b"`, or `"a", "b" or "c"`. */
export function formatChoices(choices: readonly string[]): string {
  const quoted = choices.map((c) => `"${c}"`)
  return quoted.length <= 1 ? quoted.join('') : `${quoted.slice(0, -1).join(', ')} or ${quoted[quoted.length - 1]}`
}

/** Comma-separated words, trimmed, empties dropped. */
export function parseSettingList(raw: string): string[] {
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0)
}

function parseJson(raw: string): { value: unknown } | undefined {
  try {
    return { value: JSON.parse(raw) as unknown }
  } catch {
    return undefined
  }
}

function readEnvValue(def: SettingDef, raw: string, { name, warn }: SettingEnvContext): unknown {
  const ignored = (): undefined => {
    warn(`Unrecognized ${name} "${raw}" — ignoring, falling back to the default.`)
    return undefined
  }
  switch (def.type) {
    case 'boolean':
      // Fail closed: a value that is not clearly "on" must never switch something on.
      if (raw === '1' || raw === 'true') return true
      if (raw !== '0' && raw !== 'false') warn(`${name}="${raw}" is not one of 1/true/0/false; treating it as off.`)
      return false
    case 'number':
    case 'positive':
      return Number(raw) // `invalid` reports a value that is not a number
    case 'list':
      return parseSettingList(raw)
    case 'enum':
      return def.choices?.includes(raw) ? raw : ignored()
    case 'json': {
      const parsed = parseJson(raw)
      return parsed ? parsed.value : ignored()
    }
    case 'string':
      return raw
  }
}

export function defineSettings<C extends object>(table: Record<keyof C, SettingDef>, rules: readonly SettingsRule<C>[] = []): Settings<C> {
  const keys = Object.keys(table) as (keyof C)[]
  const known = new Set<string>(keys as string[])
  const defaults: Record<string, unknown> = {}
  for (const key of keys) {
    if (table[key].default !== undefined) defaults[key as string] = table[key].default
  }
  const envName = (def: SettingDef, surface: SettingSurface): string | undefined => (surface === 'cli' ? def.env : def.buildEnv)

  return {
    keys,

    fromEnv(env, surface) {
      const values: Record<string, unknown> = {}
      const warnings: string[] = []
      for (const key of keys) {
        const def = table[key]
        const name = envName(def, surface)
        if (!name || (surface === 'build' && def.buildEnvDisplayOnly)) continue
        const raw = env[name]
        if (raw === undefined || (surface === 'build' && raw === '')) continue
        const context: SettingEnvContext = { name, surface, warn: (message) => warnings.push(message) }
        const value = def.fromEnv ? def.fromEnv(raw, context) : readEnvValue(def, raw, context)
        if (value !== undefined) values[key as string] = value
      }
      return { values: values as Partial<C>, warnings }
    },

    resolve(persisted = {}, overrides = {}) {
      const config: Record<string, unknown> = { ...defaults }
      const overridden = new Set<keyof C>()
      // Only the table's own keys: a hand-edited file's "__proto__" must not reach Object.assign and replace the prototype.
      const apply = (source: object, applied?: Set<keyof C>): void => {
        for (const [key, value] of Object.entries(source)) {
          if (!known.has(key) || value === undefined) continue
          Object.assign(config, { [key]: value })
          applied?.add(key as keyof C)
        }
      }
      apply(persisted)
      apply(overrides, overridden)
      return { config: config as C, overridden }
    },

    parse(key, raw) {
      const name = String(key)
      if (!known.has(name)) throw new SettingError(`Unknown setting "${name}"`)
      const def = table[key]
      if (def.readOnly) throw new SettingError(def.readOnly)
      switch (def.type) {
        case 'boolean':
          if (raw !== 'true' && raw !== 'false') throw new SettingError(`${name} must be "true" or "false"`)
          return raw === 'true'
        case 'enum':
          if (!def.choices?.includes(raw)) throw new SettingError(def.choicesError ?? `${name} must be ${formatChoices(def.choices ?? [])}`)
          return raw
        case 'positive': {
          const n = Number(raw)
          if (!Number.isFinite(n) || n <= 0 || (def.integer && !Number.isInteger(n))) {
            throw new SettingError(`${name} must be a positive ${def.integer ? 'integer' : 'number'}`)
          }
          return n
        }
        case 'number': {
          const n = Number(raw)
          if (raw.trim() === '' || !Number.isFinite(n)) throw new SettingError(`${name} must be a number`)
          return n
        }
        case 'list':
          return parseSettingList(raw)
        case 'json': {
          const parsed = parseJson(raw)
          if (!parsed) throw new SettingError(`${name} must be JSON`)
          return parsed.value
        }
        case 'string':
          return raw
      }
    },

    // A bare Number() of a bad environment value gives NaN, and every `spent >= NaN` is false: a ceiling silently off.
    invalid(config, options = {}) {
      const surface = options.surface ?? 'cli'
      const problems: string[] = []
      for (const key of options.keys ?? keys.filter((k) => table[k].type === 'positive')) {
        const value: unknown = config[key]
        if (value === undefined) continue
        if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
          const name = envName(table[key], surface)
          problems.push(`${String(key)} must be a positive number (got ${JSON.stringify(value)})${name ? `; check ${name}` : ''}.`)
        }
      }
      return problems
    },

    validate(patch, existing) {
      const merged = { ...existing, ...patch }
      for (const rule of rules) {
        const problem = rule(merged)
        if (problem !== undefined) throw new SettingError(problem)
      }
    },

    format(config, overridden) {
      return keys
        .map((key) => {
          const def = table[key]
          const value: unknown = config[key]
          const shown =
            value === undefined || value === '' ? '(not set)' : def.secret ? '********' : def.format ? def.format(value) : String(value)
          const pin = overridden.has(key) ? `  (env-pinned: ${def.env})` : ''
          return `  ${String(key).padEnd(14)} ${shown}${pin}${def.help ? `\n      ${def.help}` : ''}`
        })
        .join('\n')
    },
  }
}
