// Small checks a stdio tool server runs in its own process, which no other part of the server needs: whether a recipient looks like an
// address, and a feature switch read from the environment variables a parent hands down. Plain
// functions, no imports (the tool-server entry stays light). Shared part (parts.tool_server_support).

/** Minimal address check: something, an at sign, something, a dot, something. A staged action with a malformed recipient is refused before it is shown for approval. */
export function isLikelyEmailAddress(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())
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
