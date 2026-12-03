// View text: pure string helpers a screen draws. No DOM, no node:*; a surface renders what these return.
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function startOfDay(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}

/**
 * Human-readable local timestamp for list rows: "today 09:35", "yesterday", "6 Oct 2026".
 * Returns the input unchanged when it isn't a parseable date, so a bad value never renders as "NaN".
 */
export function formatTimestamp(iso: string, now: Date = new Date()): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  const dayDiff = Math.round((startOfDay(now) - startOfDay(d)) / 86_400_000)
  if (dayDiff === 0) {
    const hh = String(d.getHours()).padStart(2, '0')
    const mm = String(d.getMinutes()).padStart(2, '0')
    return `today ${hh}:${mm}`
  }
  if (dayDiff === 1) return 'yesterday'
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`
}

/** Drops markdown syntax (table pipes and separator rows, bold/italic markers, backticks, heading hashes) so snippets read as plain text. */
export function stripMarkdown(text: string): string {
  return text
    .replace(/^\s*\|?[\s:|-]*-{3,}[\s:|-]*\|?\s*$/gm, ' ')
    .replace(/\|/g, ' ')
    .replace(/(\*\*|__|`)/g, '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Cuts at a word boundary and marks the cut, so a long message never ends mid-word with no sign that more follows. */
export function clipAtWord(text: string, max: number): string {
  if (text.length <= max) return text
  const cut = text.slice(0, max)
  const lastSpace = cut.lastIndexOf(' ')
  return `${(lastSpace > max / 2 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`
}

export interface TextSegment {
  text: string
  /** True where the text is one of the query's terms (a surface draws it bold or marked). */
  match: boolean
}

/**
 * Splits `content` into segments, marking the query tokens (lowercased [a-z0-9]+ runs, the tokens a ranking tokenizer
 * would match on), so what a screen highlights is never a promise the ranking did not make. No tokens: one unmarked segment.
 */
export function highlightSegments(content: string, query: string): TextSegment[] {
  const terms = Array.from(new Set(query.toLowerCase().match(/[a-z0-9]+/g) ?? []))
  if (terms.length === 0) return [{ text: content, match: false }]
  // Scan left to right; at each position the first term (in query order) that matches there wins, as in a case-insensitive alternation.
  const lower = content.toLowerCase()
  const out: TextSegment[] = []
  let plainFrom = 0
  let i = 0
  while (i < content.length) {
    const term = terms.find((t) => lower.startsWith(t, i))
    if (term === undefined) { i++; continue }
    out.push({ text: content.slice(plainFrom, i), match: false }, { text: content.slice(i, i + term.length), match: true })
    i += term.length
    plainFrom = i
  }
  out.push({ text: content.slice(plainFrom), match: false })
  return out
}

/** A one-line snippet around the first query word when the text is long, else the leading `maxLen` characters. */
export function searchSnippet(content: string, query: string, maxLen = 160): string {
  const normalized = content.replace(/\s+/g, ' ').trim()
  if (normalized.length <= maxLen) return normalized
  const firstTerm = query.split(/\s+/).find((t) => t.length > 0)
  const matchAt = firstTerm ? normalized.toLowerCase().indexOf(firstTerm.toLowerCase()) : -1
  if (matchAt === -1) return `${normalized.slice(0, maxLen)}…`
  const start = Math.max(0, matchAt - maxLen / 2)
  const end = Math.min(normalized.length, start + maxLen)
  return `${start > 0 ? '…' : ''}${normalized.slice(start, end)}${end < normalized.length ? '…' : ''}`
}

/** Seconds without any new output before the liveness line starts counting; a short pause needs no number. */
export const LIVENESS_COUNTER_AFTER_S = 3

/** "Thinking…" at first; once the wait is worth noticing, "Working… 42s" (time since the last sign of life). */
export function formatLivenessLabel(elapsedMs: number, hasProgress: boolean): string {
  const seconds = Math.max(0, Math.floor(elapsedMs / 1000))
  if (seconds < LIVENESS_COUNTER_AFTER_S) return hasProgress ? 'Working…' : 'Thinking…'
  return `Working… ${seconds}s`
}

/** A file name with a timestamp that is safe on every file system: `<prefix>-<ISO time, colons and dots as dashes>.<extension>`. */
export function timestampedFileName(prefix: string, extension: string, now: Date = new Date()): string {
  return `${prefix}-${now.toISOString().replace(/[:.]/g, '-')}.${extension}`
}
