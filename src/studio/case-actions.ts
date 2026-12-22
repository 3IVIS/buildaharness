/**
 * Which actions a case runs, read from its structure (`steps[].run`), and which actions have failing cases, so the app map can show a
 * failure where it happened. A case whose text is not a case, or that runs nothing, belongs to no action.
 */
export function actionsOfCase(text: string): string[] {
  try {
    const steps = (JSON.parse(text) as { steps?: unknown }).steps
    if (!Array.isArray(steps)) return []
    return [...new Set(steps.flatMap((s) => (typeof (s as { run?: unknown })?.run === 'string' ? [(s as { run: string }).run] : [])))]
  } catch {
    return []
  }
}

/** Action name to the names of its failing cases. */
export function failuresByAction(cases: readonly { name: string; text: string }[], results: readonly { name: string; ok: boolean }[]): Record<string, string[]> {
  const out: Record<string, string[]> = {}
  for (const r of results) {
    if (r.ok) continue
    const text = cases.find((c) => c.name === r.name)?.text
    for (const action of text ? actionsOfCase(text) : []) (out[action] ??= []).push(r.name)
  }
  return out
}
