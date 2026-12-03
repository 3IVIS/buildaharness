import { sentenceAround, textUnitAt } from './text-anchor'

/**
 * Part: text selection units. Growing a selection by units of writing (sentence, paragraph, section, article), and when a page should save a
 * version while the writer types. Both are pure and read the text as it is now. What a heading is comes in as `headingsOf` (default: Markdown
 * ATX headings outside fenced code), so an app with other headings passes its own parser.
 */

export interface ParsedHeading {
  heading: string
  level: number
  start: number
  end: number
}

/** ATX headings outside fenced code. Text before the first heading becomes a level-0 "lead" section when it is not blank. */
export function parseHeadings(markdown: string): ParsedHeading[] {
  const found: ParsedHeading[] = []
  let offset = 0
  let fence: string | null = null
  for (const line of markdown.split('\n')) {
    const fenceMatch = /^\s{0,3}(`{3,}|~{3,})/.exec(line)
    if (fenceMatch) {
      if (fence === null) fence = fenceMatch[1][0]
      else if (fenceMatch[1][0] === fence) fence = null
    } else if (fence === null) {
      const h = /^ {0,3}(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*$/.exec(line)
      if (h) found.push({ heading: h[2].trim(), level: h[1].length, start: offset, end: markdown.length })
    }
    offset += line.length + 1
  }
  for (let i = 0; i < found.length; i++) found[i].end = i + 1 < found.length ? found[i + 1].start : markdown.length
  const firstStart = found[0]?.start ?? markdown.length
  if (markdown.slice(0, firstStart).trim()) found.unshift({ heading: '', level: 0, start: 0, end: firstStart })
  return found
}

export type HeadingsOf = (text: string) => { level: number; start: number }[]

export type SelectionUnit = 'sentence' | 'paragraph' | 'section' | 'article'
export interface SelectionRange {
  start: number
  end: number
}

function trimmed(text: string, start: number, end: number): SelectionRange {
  let a = start
  let b = end
  while (a < b && /\s/.test(text[a])) a++
  while (b > a && /\s/.test(text[b - 1])) b--
  return { start: a, end: b }
}

function paragraphAround(text: string, start: number, end: number): SelectionRange {
  const before = text.lastIndexOf('\n\n', start - 1)
  const after = text.indexOf('\n\n', end)
  return trimmed(text, before === -1 ? 0 : before + 2, after === -1 ? text.length : after)
}

/** The sections that hold `start`, the deepest first, up to the top one. The text before the first heading is a section of its own. */
function sectionsAround(text: string, start: number, headingsOf: HeadingsOf): SelectionRange[] {
  const lines = headingsOf(text).filter((h) => h.level > 0).map((h) => ({ at: h.start, level: h.level }))
  let from = -1
  for (let i = 0; i < lines.length; i++) if (lines[i].at <= start) from = i
  if (from === -1) return [trimmed(text, 0, lines[0] ? lines[0].at : text.length)]
  const out: SelectionRange[] = []
  let level = Infinity
  for (let i = from; i >= 0; i--) {
    if (lines[i].level >= level) continue
    level = lines[i].level
    const next = lines.slice(i + 1).find((l) => l.level <= level)
    out.push(trimmed(text, lines[i].at, next ? next.at : text.length))
  }
  return out
}

function contains(outer: SelectionRange, inner: SelectionRange): boolean {
  return outer.start <= inner.start && outer.end >= inner.end && outer.end - outer.start > inner.end - inner.start
}

function unitCandidates(text: string, range: SelectionRange, headingsOf: HeadingsOf): { here: SelectionRange; candidates: { range: SelectionRange; unit: SelectionUnit }[] } {
  const lo = Math.max(0, Math.min(range.start, range.end, text.length))
  const hi = Math.min(text.length, Math.max(range.start, range.end))
  const first = sentenceAround(text, lo, Math.max(lo, hi))
  const last = sentenceAround(text, Math.max(lo, hi - 1), hi)
  return {
    here: { start: lo, end: hi },
    candidates: [
      { range: trimmed(text, first.start, Math.max(first.end, last.end)), unit: 'sentence' },
      { range: paragraphAround(text, lo, hi), unit: 'paragraph' },
      ...sectionsAround(text, lo, headingsOf).map((r) => ({ range: r, unit: 'section' as const })),
      { range: trimmed(text, 0, text.length), unit: 'article' },
    ],
  }
}

export interface SelectionOptions {
  /** With false the whole article is never offered (nor a section that is all of it): the writer starts over from the sentence. */
  wholeArticle?: boolean
  headingsOf?: HeadingsOf
}

/** The next larger unit around the selection, or nothing when the whole article is already selected. */
export function expandSelection(text: string, range: SelectionRange, options: SelectionOptions = {}): { range: SelectionRange; unit: SelectionUnit } | undefined {
  const { here, candidates } = unitCandidates(text, range, options.headingsOf ?? parseHeadings)
  const whole = trimmed(text, 0, text.length)
  const isWhole = (r: SelectionRange): boolean => r.start === whole.start && r.end === whole.end
  return candidates.find((c) => c.range.end > c.range.start && contains(c.range, here) && (options.wholeArticle !== false || !isWhole(c.range)))
}

/** The unit the selection is: exactly a sentence, paragraph or section is that unit; a cursor or phrase is the sentence around it; anything longer, the smallest unit that holds it. */
export function unitOfSelection(text: string, range: SelectionRange, options: Pick<SelectionOptions, 'headingsOf'> = {}): { range: SelectionRange; unit: SelectionUnit } | undefined {
  const { here, candidates } = unitCandidates(text, range, options.headingsOf ?? parseHeadings)
  const t = trimmed(text, here.start, here.end)
  return candidates.find((c) => c.range.end > c.range.start && c.range.start <= t.start && c.range.end >= t.end && (c.unit !== 'sentence' || !text.slice(c.range.start, c.range.end).includes('\n')) && (c.unit !== 'paragraph' || !text.slice(c.range.start, c.range.end).includes('\n\n')))
}

export interface AutosaveStep {
  /** `after`: save the text as it is now. `before`: save the text as it was before this change (how the sentence stood when the writer left it). */
  moment: 'before' | 'after' | null
  /** Where the sentence being edited starts, to hand back with the next change. */
  sentenceStart: number | null
}

/**
 * When to save a version by itself while the writer types: a sentence was finished (. ? !), a heading line was completed, or the writer began
 * changing a different sentence from the one they were editing. Looks at the text before and after one change.
 */
export function autosaveStep(prev: string, next: string, lastSentenceStart: number | null, options: { headingsOf?: HeadingsOf } = {}): AutosaveStep {
  const headingsOf = options.headingsOf ?? parseHeadings
  const completedHeadings = (text: string): number => headingsOf(text).filter((h) => h.level > 0 && text.indexOf('\n', h.start) !== -1).length
  const sentenceEnds = (text: string): number => (text.match(/[.!?](?=\s|$)/g) ?? []).length
  if (prev === next) return { moment: null, sentenceStart: lastSentenceStart }
  let p = 0
  const max = Math.min(prev.length, next.length)
  while (p < max && prev[p] === next[p]) p++
  const sentenceStart = textUnitAt(next, p)?.start ?? null
  if (completedHeadings(next) > completedHeadings(prev)) return { moment: 'after', sentenceStart }
  if (sentenceEnds(next) > sentenceEnds(prev)) return { moment: 'after', sentenceStart }
  const was = textUnitAt(prev, p)?.start ?? null
  if (was !== null && lastSentenceStart !== null && was !== lastSentenceStart) return { moment: 'before', sentenceStart }
  return { moment: null, sentenceStart }
}
