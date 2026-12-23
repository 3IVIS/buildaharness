/**
 * Stored source passages: the passage as read, its address, the date and a fingerprint, so a later read can tell whether the source changed.
 * Whether a difference MATTERS is a model judgement and is not made here. Source text is data, never instructions: `renderSources` wraps every
 * passage as untrusted (except a kind the caller names as the person's own words). Pure; the app stores the sources.
 */
import { defangUntrustedTags, wrapUntrusted } from './untrusted'

export type Freshness = 'unchecked' | 'current' | 'changed' | 'unreachable'

/** What the rules here need of a source; an app's own source type adds the rest. */
export interface PassageSource {
  kind: string
  address?: string
  lines?: LineRange
  passage?: string
  readAt?: string
  fingerprint?: string
  freshness: Freshness | string
}

/** A fast, stable 53-bit hash (cyrb53) as hex. Not cryptographic: it only detects change. Whitespace differences do not count as change. */
export function fingerprintPassage(passage: string): string {
  const text = passage.replace(/\s+/g, ' ').trim()
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16)
}

export type LineRange = { from: number; to: number }

/**
 * A line range from the text a writer types into a field or from a link fragment: "40-60", "40–60", "L40-L60", "lines 40 to 60", "40".
 * It reads the numbers only; the first is the start and the second (if any) the end. Nothing is parsed from the meaning of words.
 */
export function parseLineRange(text: string): LineRange | undefined {
  const nums = text.match(/\d+/g)?.map(Number).filter((n) => n >= 1)
  if (!nums || nums.length === 0 || nums.length > 2) return undefined
  const from = nums[0]
  const to = nums[1] ?? from
  return to >= from ? { from, to } : { from: to, to: from }
}

/** Only the given lines (1-based, inclusive) of a text; a range past the end is cut at the end, and an empty result means the range misses the text. */
export function sliceLines(text: string, range: LineRange): string {
  return text.split('\n').slice(range.from - 1, range.to).join('\n')
}

/** What a stored passage holds when the source keeps only some lines: the whole text otherwise. */
export function excerptFor(source: { lines?: LineRange }, text: string): string {
  return source.lines ? sliceLines(text, source.lines) : text
}

/**
 * A link to one file in a GitHub repository (github.com/o/r/blob/ref/path, or raw.githubusercontent.com), with the line range of an #L10-L20 fragment.
 * `rawUrl` is where the file's text is fetched from. Anything else is undefined: such a link is an ordinary web page.
 */
export function parseRepoFileLink(address: string): { rawUrl: string; path: string; lines?: LineRange } | undefined {
  let u: URL
  try {
    u = new URL(address)
  } catch {
    return undefined
  }
  if (u.protocol !== 'https:') return undefined
  const lines = u.hash.startsWith('#L') ? parseLineRange(u.hash) : undefined
  const parts = u.pathname.split('/').filter(Boolean)
  if (u.hostname === 'github.com' && parts.length >= 5 && parts[2] === 'blob') {
    const [owner, repo, , ref, ...rest] = parts
    return { rawUrl: `https://raw.githubusercontent.com/${owner}/${repo}/${ref}/${rest.join('/')}`, path: rest.join('/'), lines }
  }
  if (u.hostname === 'raw.githubusercontent.com' && parts.length >= 4) return { rawUrl: `https://raw.githubusercontent.com${u.pathname}`, path: parts.slice(3).join('/'), lines }
  return undefined
}

const TEXT_EXTENSIONS = ['.txt', '.md', '.mdx', '.markdown', '.rst', '.csv', '.tsv', '.json', '.log']
const CODE_EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.py', '.rb', '.go', '.rs', '.java', '.kt', '.swift', '.c', '.h', '.cc', '.cpp', '.hpp', '.cs', '.php', '.sh', '.bash', '.sql', '.yaml', '.yml', '.toml', '.ini', '.xml', '.html', '.css', '.scss', '.lua', '.r', '.scala']

/** A PDF or Word file: not text, so the page has to extract its text before it is stored (the extraction needs the browser, so it is not done here). */
export function documentFormatForFile(file: { name: string; type?: string }): 'pdf' | 'docx' | undefined {
  const name = file.name.toLowerCase()
  const type = file.type ?? ''
  if (name.endsWith('.pdf') || type === 'application/pdf') return 'pdf'
  if (name.endsWith('.docx') || type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') return 'docx'
  return undefined
}

/**
 * What kind of source a dropped file is, from its name and type: code (program text, so claims about what it does are checked against the
 * code itself), an uploaded text document, or undefined when it cannot be read as text. PDF and Word files count as uploaded documents; the caller reads the file's text (see `documentFormatForFile`).
 */
export function sourceKindForFile(file: { name: string; type?: string }): 'code' | 'upload' | undefined {
  const name = file.name.toLowerCase()
  if (documentFormatForFile(file)) return 'upload'
  if (CODE_EXTENSIONS.some((e) => name.endsWith(e))) return 'code'
  if (TEXT_EXTENSIONS.some((e) => name.endsWith(e)) || (file.type ?? '').startsWith('text/')) return 'upload'
  return undefined
}


/** The source with a newly read passage stored: the lines it keeps are cut from the text, the fingerprint and the time are set, and it reads as current. */
export function withPassage<S extends PassageSource>(source: S, text: string, now: string): S {
  const passage = excerptFor(source, text)
  return { ...source, passage, readAt: now, fingerprint: fingerprintPassage(passage), freshness: 'current' }
}

/**
 * Records the result of reading a source again. Same fingerprint: current. Different: changed (the stored passage is
 * kept as read until the person accepts the new one, so a check never silently moves to new text). Unreadable: unreachable.
 */
export function recheckPassage<S extends PassageSource>(source: S, result: { passage: string } | { unreachable: true }, now: string): S {
  if ('unreachable' in result) return { ...source, freshness: 'unreachable' }
  const fp = fingerprintPassage(result.passage)
  return fp === source.fingerprint ? { ...source, freshness: 'current', readAt: now } : { ...source, freshness: 'changed' }
}

/** The person accepts the newly read text: it replaces the stored passage and the fingerprint. */
export function acceptNewPassage<S extends PassageSource>(source: S, passage: string, now: string): S {
  return { ...source, passage, readAt: now, fingerprint: fingerprintPassage(passage), freshness: 'current' }
}

export const DEFAULT_SOURCES_BUDGET_CHARS = 16000

/**
 * The stored sources as text for a model: each one's address and the passage as read, cut to its share of a fixed budget so a few large documents
 * cannot crowd out the rest. Empty when no source has text. Every passage is wrapped as untrusted, except those of the `ownKinds` (the person's own say-so).
 */
export function renderSources(sources: readonly { kind: string; address?: string; passage?: string }[], budget: number = DEFAULT_SOURCES_BUDGET_CHARS, ownKinds: readonly string[] = ['say_so']): string {
  const withText = sources.filter((x) => (x.passage ?? '').trim() !== '')
  if (withText.length === 0) return ''
  const share = Math.max(1500, Math.floor(budget / withText.length))
  return withText
    .map((x, i) => {
      const text = (x.passage as string).trim()
      const cut = text.length > share ? `${text.slice(0, share)}\n[... the rest of this source is not shown]` : text
      return `Source ${i + 1} (${x.kind}${x.address ? `: ${defangUntrustedTags(x.address)}` : ''}):\n${ownKinds.includes(x.kind) ? cut : wrapUntrusted(cut)}`
    })
    .join('\n\n')
}


/** The longest run of words scored as one piece; text with no sentence ends (a page's menu, flattened) is cut into overlapping runs of this size. */
const EXCERPT_WORDS = 32

const wordsOf = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}]+/gu)?.filter((w) => w.length > 2) ?? []
const flat = (text: string): string => text.replace(/\s+/g, ' ').trim()

/** Whether `quote` is in the passage word for word (runs of whitespace aside). */
export function passageHasQuote(passage: string, quote: string): boolean {
  const q = flat(quote)
  return q.length > 0 && flat(passage).includes(q)
}

/** The pieces of a passage an excerpt can be: its sentences, a long one cut into overlapping runs of words. */
function excerptPieces(passage: string): string[] {
  const out: string[] = []
  for (const line of passage.split('\n')) {
    for (const sentence of line.split(/(?<=[.!?])\s+/)) {
      const words = sentence.split(/\s+/).filter(Boolean)
      if (words.length === 0) continue
      if (words.length <= EXCERPT_WORDS) { out.push(words.join(' ')); continue }
      for (let at = 0; at < words.length; at += EXCERPT_WORDS / 2) {
        out.push(words.slice(at, at + EXCERPT_WORDS).join(' '))
        if (at + EXCERPT_WORDS >= words.length) break
      }
    }
  }
  return out
}

/**
 * The part of a stored passage to show beside a claim: the quote the check gave when it really is in the passage, else the piece that shares the most
 * of the claim's rarer words (never the top of the page just because it is first). This only chooses what to display; it judges nothing.
 * A passage that shares no word with the claim gives its opening.
 */
export function passageExcerpt(passage: string, claim: string, quote?: string, max = 220): string {
  const clip = (t: string): string => (t.length > max ? `${t.slice(0, t.lastIndexOf(' ', max) > max / 2 ? t.lastIndexOf(' ', max) : max)}…` : t)
  if (quote && passageHasQuote(passage, quote)) return clip(flat(quote))
  const pieces = excerptPieces(passage)
  if (pieces.length === 0) return ''
  const sets = pieces.map((p) => new Set(wordsOf(p)))
  const weights = [...new Set(wordsOf(claim))].map((w) => [w, sets.filter((x) => x.has(w)).length] as const).filter(([, n]) => n > 0)
  let best = 0
  let score = 0
  sets.forEach((set, i) => {
    const s = weights.reduce((sum, [w, n]) => (set.has(w) ? sum + Math.log(1 + pieces.length / n) : sum), 0)
    if (s > score) { score = s; best = i }
  })
  return `${best > 0 ? '…' : ''}${clip(pieces[best])}`
}
