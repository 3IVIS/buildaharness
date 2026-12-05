// Finding a quoted passage again in text that changes. Pure: no data of any app, no clock, no files.

/** A stretch of text by character offsets. */
export interface TextRange {
  start: number
  end: number
}

/** A range and the words in it. */
export interface TextUnit extends TextRange {
  quote: string
}

/** A quoted passage with where it was and, optionally, the words around it. */
export interface Anchor {
  quote: string
  /** Where the quote started when it was last found. */
  start: number
  /** The words just before and after the quote when it was anchored, for telling equal passages apart. */
  before?: string
  after?: string
}

export type AnchorHow = 'exact' | 'tolerant' | 'context'

/** Where an anchor is now, or why it is gone. `how` says which rule found it. */
export type AnchorFound = { found: true; start: number; end: number; how: AnchorHow } | { found: false }

/** The occurrence of `quote` closest to `hint` (the first when two are equally close), or -1 when the quote is not in the text or is empty. */
export function findNearest(text: string, quote: string, hint = 0): number {
  if (!quote) return -1
  let best = -1
  let at = text.indexOf(quote)
  while (at !== -1) {
    if (best === -1 || Math.abs(at - hint) < Math.abs(best - hint)) best = at
    at = text.indexOf(quote, at + 1)
  }
  return best
}

const isWs = (c: string): boolean => /\s/.test(c)

/**
 * The occurrence of `quote` closest to `hint` where any run of white space (a line break, two spaces, a tab) in the text
 * counts as equal to any run in the quote. Returns the range in the text, or undefined. A quote with no words is never found.
 */
export function findTolerant(text: string, quote: string, hint = 0): TextRange | undefined {
  const words = quote.split(/\s+/).filter((w) => w.length > 0)
  if (words.length === 0) return undefined
  let best: TextRange | undefined
  let from = 0
  for (;;) {
    const at = text.indexOf(words[0], from)
    if (at === -1) break
    from = at + 1
    let pos = at + words[0].length
    let ok = true
    for (let i = 1; i < words.length; i++) {
      const gapStart = pos
      while (pos < text.length && isWs(text[pos])) pos++
      if (pos === gapStart || !text.startsWith(words[i], pos)) { ok = false; break }
      pos += words[i].length
    }
    if (ok && (best === undefined || Math.abs(at - hint) < Math.abs(best.start - hint))) best = { start: at, end: pos }
  }
  return best
}

/** The words around a range, to remember with an anchor. */
export function contextAround(text: string, range: TextRange, size = 24): { before: string; after: string } {
  return { before: text.slice(Math.max(0, range.start - size), range.start), after: text.slice(range.end, range.end + size) }
}

const commonSuffix = (a: string, b: string): number => {
  let n = 0
  while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++
  return n
}
const commonPrefix = (a: string, b: string): number => {
  let n = 0
  while (n < a.length && n < b.length && a[n] === b[n]) n++
  return n
}

/**
 * Among the exact occurrences of the quote, the one whose surroundings agree most with the remembered `before` and `after`
 * (ties go to the one nearest the old start). Undefined when the quote is not in the text, or when no occurrence shares
 * any surrounding word with the anchor.
 */
export function findWithContext(text: string, anchor: Anchor): number | undefined {
  if (!anchor.quote || (!anchor.before && !anchor.after)) return undefined
  let best: number | undefined
  let bestScore = 0
  for (let at = text.indexOf(anchor.quote); at !== -1; at = text.indexOf(anchor.quote, at + 1)) {
    const score = commonSuffix(text.slice(Math.max(0, at - (anchor.before?.length ?? 0)), at), anchor.before ?? '') + commonPrefix(text.slice(at + anchor.quote.length), anchor.after ?? '')
    if (score > bestScore || (score === bestScore && score > 0 && best !== undefined && Math.abs(at - anchor.start) < Math.abs(best - anchor.start))) { best = at; bestScore = score }
  }
  return best
}

/**
 * Where the anchor is in the text now. Tries, in order: the exact quote nearest to where it was (with context to choose between
 * equal passages when the anchor has any), then the quote with white space allowed to differ. Not found is a result, not an error.
 * `rules` limits what may be used (default all three); an app whose stored anchors were made by the exact rule alone passes `['exact']`.
 */
export function locateAnchor(text: string, anchor: Anchor, rules: readonly AnchorHow[] = ['exact', 'tolerant', 'context']): AnchorFound {
  const exact = findNearest(text, anchor.quote, anchor.start)
  if (exact !== -1) {
    const withContext = rules.includes('context') && (anchor.before || anchor.after) ? findWithContext(text, anchor) : undefined
    const at = withContext ?? exact
    return { found: true, start: at, end: at + anchor.quote.length, how: withContext !== undefined && withContext !== exact ? 'context' : 'exact' }
  }
  const loose = rules.includes('tolerant') ? findTolerant(text, anchor.quote, anchor.start) : undefined
  return loose ? { found: true, start: loose.start, end: loose.end, how: 'tolerant' } : { found: false }
}

/**
 * Follows every item's anchor through an edit and returns a list of the same length and order: nothing is dropped. `settle` is
 * given each item that has an anchor and where its anchor is now (found at a range, or gone) and returns the item as it should
 * be kept: Write marks a comment whose words are gone `outdated`, and a suggestion `stale`. An item with no anchor is kept as it is.
 */
export function refreshAnchors<T>(items: readonly T[], text: string, options: { anchorOf: (item: T) => Anchor | undefined; settle: (item: T, now: AnchorFound) => T; rules?: readonly AnchorHow[] }): T[] {
  return items.map((item) => {
    const anchor = options.anchorOf(item)
    return anchor ? options.settle(item, locateAnchor(text, anchor, options.rules)) : item
  })
}

const SENTENCE_END = new Set(['.', '!', '?'])

/** The sentence around a quote: back to the end of the previous sentence or the start of the line, forward to the end punctuation or the end of the line. A list bullet, quote mark or heading hash at the start is not part of it. */
export function sentenceAround(text: string, start: number, end: number): TextRange {
  let s = start
  while (s > 0 && text[s - 1] !== '\n' && !(SENTENCE_END.has(text[s - 1]) && /\s/.test(text[s] ?? ''))) s--
  while (s < start && (/\s/.test(text[s]) || '-*+>#'.includes(text[s]))) s++
  let e = end
  while (e < text.length && text[e] !== '\n' && !(SENTENCE_END.has(text[e - 1]) && (e === text.length || /\s/.test(text[e])))) e++
  return { start: s, end: e }
}

const isEnd = (c: string): boolean => c === '.' || c === '!' || c === '?'
const isSpace = (c: string | undefined): boolean => c === undefined || c === ' ' || c === '\n' || c === '\t' || c === '\r'

function trimUnit(text: string, a: number, b: number): TextUnit | undefined {
  while (a < b && isSpace(text[a])) a++
  while (b > a && isSpace(text[b - 1])) b--
  return b > a ? { start: a, end: b, quote: text.slice(a, b) } : undefined
}

/** The selection (trimmed) if there is one, else the sentence around the cursor, never crossing a blank line. A line that starts with `#` is its own unit. */
export function textUnitAt(text: string, start: number, end: number = start): TextUnit | undefined {
  const lo = Math.max(0, Math.min(start, end))
  const hi = Math.min(text.length, Math.max(start, end))
  if (hi > lo) return trimUnit(text, lo, hi)
  const before = text.lastIndexOf('\n\n', lo - 1)
  const after = text.indexOf('\n\n', lo)
  const pStart = before === -1 ? 0 : before + 2
  const pEnd = after === -1 ? text.length : after
  const lineStart = text.lastIndexOf('\n', lo - 1) + 1
  const lineEndAt = text.indexOf('\n', lo)
  const lineEnd = lineEndAt === -1 ? text.length : lineEndAt
  if (text[lineStart] === '#') return trimUnit(text, lineStart, lineEnd)
  let a = pStart
  for (let i = lo - 1; i >= pStart; i--) {
    if (isEnd(text[i]) && isSpace(text[i + 1])) { a = i + 1; break }
  }
  let b = pEnd
  for (let i = lo; i < pEnd; i++) {
    if (isEnd(text[i]) && isSpace(text[i + 1])) { b = i + 1; break }
  }
  return trimUnit(text, a, b)
}
