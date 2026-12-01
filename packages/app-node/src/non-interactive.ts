/**
 * What a run does when nobody may be there to answer. `decline`: every approval is refused without touching input.
 * `require-tty`: refuse to start unless input is a terminal, instead of failing at the first approval.
 */
export type NonInteractiveMode = 'decline' | 'require-tty'

/** Reads the mode from `env[variable]`. An unrecognised value warns and counts as unset, so a typo is never silent. */
export function resolveNonInteractiveMode(
  env: Record<string, string | undefined>,
  variable: string,
  warn: (message: string) => void = (message) => console.error(message),
): NonInteractiveMode | undefined {
  const raw = env[variable]
  if (raw === undefined) return undefined
  if (raw === 'decline' || raw === 'require-tty') return raw
  warn(`[warning] ${variable}="${raw}" is not "decline" or "require-tty" — ignoring.`)
  return undefined
}
