// Small checks a stdio tool server runs in its own process, which no other part of the server needs: whether a recipient looks like an
// address, and a feature switch read from the environment variables a parent hands down. Plain
// functions, no imports (the tool-server entry stays light). Shared part (parts.tool_server_support).

/**
 * Whether this is one address mail can be sent to: something, one at sign, a domain with a dot that neither starts nor ends with one,
 * and no spaces, angle brackets or separators. The one rule for staging a message and for sending it (mail-send's parseAddressList),
 * so nothing is shown for approval that the sender then refuses. A list is not one address.
 */
export function isLikelyEmailAddress(value: string): boolean {
  const address = value.trim()
  const at = address.indexOf('@')
  const domain = address.slice(at + 1)
  return at > 0 && at === address.lastIndexOf('@') && ![...address].some((c) => c.trim() === '' || '<>,;'.includes(c))
    && domain.includes('.') && !domain.startsWith('.') && !domain.endsWith('.')
}

/**
 * A switch pinned by environment variables, first one set wins: `1`, `true`, `on` and `yes` (any case) are on; any other set value
 * holds it off (fail closed to the older behaviour); none set (or only blanks) gives `whenUnset`.
 */
export function switchFromEnv(env: Readonly<Record<string, string | undefined>>, names: readonly string[], whenUnset: boolean): boolean {
  for (const name of names) {
    const value = (env[name] ?? '').trim().toLowerCase()
    if (value !== '') return ['1', 'true', 'on', 'yes'].includes(value)
  }
  return whenUnset
}
