/**
 * Reading an on/off setting from an environment variable, the way every `AUDIT_*` switch does. A switch that is ON by default stays on
 * unless the value is `0`/`false`/`off`/`no`/`disabled`; a switch that is OFF by default turns on only for `1`/`true`/`on`/`yes`/`enabled`.
 * Anything else keeps the default (a typo does not flip a switch). The environment is a port: pass one, or the process's own when there is one.
 */
export type FlagEnv = Record<string, string | undefined>

/** The words that switch something off and on, for every reader of a switch (lower case, trimmed). */
export const OFF_WORDS: readonly string[] = ['0', 'false', 'off', 'no', 'disabled']
export const ON_WORDS: readonly string[] = ['1', 'true', 'on', 'yes', 'enabled']

/** The environment to read: the one passed, else the process's (none in a browser: empty). */
export function flagEnv(env?: FlagEnv): FlagEnv {
  return env ?? (typeof process !== 'undefined' ? process.env : {})
}

/** A switch that is on unless switched off. An unset or empty value is on. */
export function flagDefaultOn(name: string, env?: FlagEnv): boolean {
  const raw = String(flagEnv(env)[name] ?? '').trim().toLowerCase()
  if (raw === '') return true
  return !OFF_WORDS.includes(raw)
}

/** A switch that is off unless switched on. */
export function flagDefaultOff(name: string, env?: FlagEnv): boolean {
  const raw = String(flagEnv(env)[name] ?? '').trim().toLowerCase()
  return ON_WORDS.includes(raw)
}
