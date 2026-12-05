/**
 * Redaction of secrets in text that is logged or printed. The patterns are data: a list of regular expressions and what to put
 * in their place. URL credentials are one built-in rule; an app adds its own patterns (key prefixes, header values).
 */

export const MASK = '***'

/** A URL with any user:password, and every query-string value, masked, so a credential embedded in it is never printed. Text that is not a URL is returned unchanged. */
export function redactUrlCredentials(text: string): string {
  let url: URL
  try {
    url = new URL(text)
  } catch {
    return text
  }
  if (!url.username && !url.password && !url.search) return text
  if (url.username) url.username = MASK
  if (url.password) url.password = MASK
  for (const key of [...url.searchParams.keys()]) url.searchParams.set(key, MASK)
  return url.toString().split('%2A%2A%2A').join(MASK)
}

export interface RedactionPattern {
  name: string
  /** Matched globally. A capture group named `secret`, or the whole match, is replaced. */
  pattern: RegExp
  replacement?: string
}

export interface Redactor {
  /** Masks URL credentials in any URL-shaped word, then applies the patterns in order. */
  line(text: string): string
  /** Names of the patterns that matched, for a count in a log. */
  matched(text: string): string[]
}

export function createRedactor(patterns: readonly RedactionPattern[] = [], options: { urls?: boolean } = {}): Redactor {
  const urls = options.urls ?? true
  const compiled = patterns.map((p) => ({ ...p, re: new RegExp(p.pattern.source, p.pattern.flags.includes('g') ? p.pattern.flags : `${p.pattern.flags}g`) }))
  return {
    line(text) {
      let out = text
      if (urls) out = out.split(/(\s+)/).map((word) => (/^[a-z][a-z0-9+.-]*:\/\//i.test(word) ? redactUrlCredentials(word) : word)).join('')
      for (const p of compiled) {
        out = out.replace(p.re, (...args) => {
          const groups = args[args.length - 1] as Record<string, string> | undefined
          const whole = args[0] as string
          const secret = typeof groups === 'object' ? groups.secret : undefined
          const mask = p.replacement ?? MASK
          return secret ? whole.replace(secret, mask) : mask
        })
      }
      return out
    },
    matched: (text) => compiled.filter((p) => new RegExp(p.re.source, p.re.flags).test(text)).map((p) => p.name),
  }
}
