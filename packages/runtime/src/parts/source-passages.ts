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

/** A PDF, Word or PowerPoint file: not text, so the page has to extract its text before it is stored (the extraction needs the browser, so it is not done here). */
export function documentFormatForFile(file: { name: string; type?: string }): 'pdf' | 'docx' | 'doc' | 'pptx' | 'ppt' | undefined {
  const name = file.name.toLowerCase()
  const type = file.type ?? ''
  if (name.endsWith('.pdf') || type === 'application/pdf') return 'pdf'
  if (name.endsWith('.docx') || type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') return 'docx'
  if (name.endsWith('.pptx') || name.endsWith('.ppsx') || type === 'application/vnd.openxmlformats-officedocument.presentationml.presentation') return 'pptx'
  if (name.endsWith('.doc') || type === 'application/msword') return 'doc'
  if (name.endsWith('.ppt') || name.endsWith('.pps') || type === 'application/vnd.ms-powerpoint') return 'ppt'
  return undefined
}

/**
 * What kind of source a dropped file is, from its name and type: code (program text, so claims about what it does are checked against the
 * code itself), an uploaded text document, or undefined when it cannot be read as text. PDF, Word and PowerPoint files count as uploaded documents; the caller reads the file's text (see `documentFormatForFile`).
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


// Short words (the, and, for) say nothing about where a claim is backed; a plural counts as its singular.
const wordsOf = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}]+/gu)?.filter((w) => w.length > 3 || /\d/.test(w)).map((w) => (w.length > 4 && w.endsWith('s') ? w.slice(0, -1) : w)) ?? []
const flat = (text: string): string => text.replace(/\s+/g, ' ').trim()

/** Whether `quote` is in the passage word for word (runs of whitespace aside). */
export function passageHasQuote(passage: string, quote: string): boolean {
  const q = flat(quote)
  return q.length > 0 && flat(passage).includes(q)
}

/**
 * The part of a stored passage to show beside a claim: the quote the check gave when it really is in the passage, else the run of words (within one
 * sentence) that holds the most of the claim's rarer words, never the top of the page just because it is first. This only chooses what to display;
 * it judges nothing. A passage that shares no word with the claim gives its opening.
 */
export function passageExcerpt(passage: string, claim: string, quote?: string, max = 220): string {
  if (quote && passageHasQuote(passage, quote)) {
    const q = flat(quote)
    return q.length > max ? `${q.slice(0, max)}…` : q
  }
  // A page's menu flattened into one line has no sentence ends, so a run of words is taken rather than a whole sentence.
  const sentences = passage.split('\n').flatMap((l) => l.split(/(?<=[.!?])\s+/)).map((x) => x.split(/\s+/).filter(Boolean)).filter((x) => x.length > 0)
  if (sentences.length === 0) return ''
  const count = new Map<string, number>()
  for (const w of wordsOf(passage)) count.set(w, (count.get(w) ?? 0) + 1)
  const total = [...count.values()].reduce((a, b) => a + b, 0)
  const weight = new Map([...new Set(wordsOf(claim))].filter((w) => count.has(w)).map((w) => [w, Math.log(1 + total / (count.get(w) as number))]))
  let best = { score: 0, sentence: 0, from: 0 }
  sentences.forEach((words, sentence) => {
    const found = words.map((w) => wordsOf(w).filter((x) => weight.has(x)))
    for (let from = 0; from < words.length; from++) {
      const seen = new Set<string>()
      const distinct = new Set<string>()
      let taken = 0
      for (let at = from, length = 0; at < words.length && (length += words[at].length + 1) <= max + 1; at++, taken++) {
        distinct.add(words[at].toLowerCase())
        for (const w of found[at]) seen.add(w)
      }
      // Menus, footers and carousels say the same words over and over, so a run that repeats itself counts for less than prose.
      const score = [...seen].reduce((sum, w) => sum + (weight.get(w) as number), 0) * (distinct.size / Math.max(1, taken)) ** 2
      if (score > best.score) best = { score, sentence, from }
    }
  })
  const words = sentences[best.sentence]
  // The first run that scored best ends at its last match; start a little later when the rest of the sentence leaves room, so the match is not at the very edge.
  let from = best.from
  const length = (a: number): number => words.slice(a).join(' ').length
  while (from > 0 && length(from) < max && length(from - 1) <= max) from--
  const rest = words.slice(from).join(' ')
  const cut = rest.lastIndexOf(' ', max)
  const shown = rest.length > max ? `${rest.slice(0, cut > 0 ? cut : max)}…` : rest
  return `${from > 0 || best.sentence > 0 ? '…' : ''}${shown}`
}
