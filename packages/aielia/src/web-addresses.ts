/** The model's addresses that really are web addresses (parsed, not pattern-matched), without repeats, at most `max`. */
export function webAddresses(raw: unknown, max: number): string[] {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  for (const item of raw) {
    if (typeof item !== 'string') continue
    try {
      const url = new URL(item.trim())
      if ((url.protocol === 'http:' || url.protocol === 'https:') && !out.includes(url.href)) out.push(url.href)
    } catch { /* not an address */ }
  }
  return out.slice(0, max)
}
