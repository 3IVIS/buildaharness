// A family of checks switched together: one mode (enabled or disabled), a list that turns named families back on and a list that turns
// named families off (off wins). Read at call time from an environment. Shared part (parts.family_switches).
type EnvLike = Readonly<Record<string, string | undefined>>

export interface FamilySwitchesOptions<F extends string> {
  /** Every family, in the order they are listed. */
  families: readonly F[]
  /** The variable holding `enabled` or `disabled`. */
  modeVar: string
  /** The variable naming families to turn on (`all` for every family). */
  onVar: string
  /** The variable naming families to turn off; wins over `onVar` and over `enabled`. */
  offVar: string
  /** The mode when the variable is unset or empty. */
  defaultMode: 'enabled' | 'disabled'
  /** The environment when a call passes none (default `process.env` when there is one, else empty). */
  defaultEnv?: () => EnvLike
  /** Where a warning goes (default `console.error` with a `[warning] ` prefix); each message is sent once. */
  warn?: (message: string) => void
}

export interface FamilySwitches<F extends string> {
  isFamily(value: string): value is F
  /** Unset or empty gives the default silently; an unrecognised value gives the default with a warning. */
  resolveMode(env?: EnvLike): 'enabled' | 'disabled'
  /** Every family switched off: named in off, or not named in on while the mode is disabled. */
  resolveOff(env?: EnvLike): ReadonlySet<F>
  /** True only if the family is switched on. */
  active(family: F, env?: EnvLike): boolean
  /** The off families as a comma list, for an out-of-process helper. */
  offEnvValue(env?: EnvLike): string
}

export function createFamilySwitches<F extends string>(options: FamilySwitchesOptions<F>): FamilySwitches<F> {
  const { families, modeVar, onVar, offVar, defaultMode } = options
  const warned = new Set<string>()
  const warnOnce = (message: string): void => {
    if (warned.has(message)) return
    warned.add(message)
    if (options.warn) options.warn(message)
    else console.error(`[warning] ${message}`)
  }
  const source = (env?: EnvLike): EnvLike => env ?? (options.defaultEnv ? options.defaultEnv() : typeof process !== 'undefined' && process.env ? process.env : {})
  const isFamily = (v: string): v is F => (families as readonly string[]).includes(v)

  const resolveMode = (env?: EnvLike): 'enabled' | 'disabled' => {
    const raw = String(source(env)[modeVar] ?? '').trim().toLowerCase()
    if (raw === '') return defaultMode
    if (raw === 'enabled' || raw === 'disabled') return raw
    warnOnce(`${modeVar}="${raw}" is not "enabled" or "disabled" — using the default (${defaultMode}).`)
    return defaultMode
  }

  const parse = (varName: string, raw: string | undefined): Set<F> => {
    const out = new Set<F>()
    for (const token of String(raw ?? '').split(',')) {
      const name = token.trim().toLowerCase()
      if (name === '') continue
      if (name === 'all') for (const f of families) out.add(f)
      else if (isFamily(name)) out.add(name)
      else warnOnce(`${varName} names unknown family "${name}" — ignored (known: ${families.join(', ')}).`)
    }
    return out
  }

  const resolveOff = (env?: EnvLike): ReadonlySet<F> => {
    const s = source(env)
    const off = parse(offVar, s[offVar])
    const on = parse(onVar, s[onVar])
    if (resolveMode(s) === 'disabled') for (const f of families) if (!on.has(f)) off.add(f)
    return off
  }

  return {
    isFamily,
    resolveMode,
    resolveOff,
    active: (family, env) => !resolveOff(env).has(family),
    offEnvValue: (env) => [...resolveOff(env)].join(','),
  }
}
