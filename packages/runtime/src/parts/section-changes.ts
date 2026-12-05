import { parseHeadings as parseSections } from './text-selection'

/**
 * What a change did to an article, read from the text before and after: the outline (sections added, removed, renamed, moved) and the
 * sections whose wording changed. A comparison of the two texts, so the chat can say exactly what happened without asking a model.
 */
export interface SectionChange {
  outline: { added: string[]; removed: string[]; renamed: { from: string; to: string }[]; moved: string[] }
  /** The added sections that came with text of their own. */
  addedWithText: string[]
  /** Sections that kept their heading and whose text changed. */
  reworded: string[]
  /** What was done to the text of each of those, judged by how much of the old wording is left. */
  how: Record<string, SectionEdit>
}

export type SectionEdit = 'wrote' | 'cleared' | 'rewrote' | 'added to' | 'shortened' | 'reworded'

interface Part { heading: string; body: string }

const LEAD = 'the opening text'

function parts(markdown: string): Part[] {
  return parseSections(markdown).map((s) => ({ heading: s.level === 0 ? LEAD : s.heading, body: markdown.slice(s.start, s.end).replace(/^.*\n?/, (l) => (s.level === 0 ? l : '')).replace(/\s+/g, ' ').trim() }))
}

/**
 * What was done to a section's text, from how much of its old words are still in it and how much longer or shorter it got: text where there was
 * none was written, nearly nothing left of the old is a rewrite, the old kept and more around it is an addition, and so on.
 */
const PLACEHOLDER_WORDS = 20

function kindOfEdit(before: string, after: string): SectionEdit {
  if (!before) return 'wrote'
  if (!after) return 'cleared'
  // A word is its letters and digits: a comma or full stop after it does not make it another word.
  const isWordChar = (c: string): boolean => c.toLowerCase() !== c.toUpperCase() || (c >= '0' && c <= '9')
  const wordsOf = (text: string): string[] => text.toLowerCase().split(' ').map((w) => { let a = 0; let z = w.length; while (a < z && !isWordChar(w[a])) a++; while (z > a && !isWordChar(w[z - 1])) z--; return w.slice(a, z) }).filter(Boolean)
  const count = (text: string): Map<string, number> => { const m = new Map<string, number>(); for (const w of wordsOf(text)) m.set(w, (m.get(w) ?? 0) + 1); return m }
  const was = count(before)
  const now = count(after)
  let kept = 0
  for (const [w, n] of was) kept += Math.min(n, now.get(w) ?? 0)
  const oldWords = Math.max(1, wordsOf(before).length)
  const newWords = wordsOf(after).length
  const left = kept / oldWords
  // A line or two of placeholder that grew into real text is text written where there was a prompt, even if a few small words are shared.
  if (oldWords <= PLACEHOLDER_WORDS && newWords >= oldWords * 4 && left < 0.8) return 'wrote'
  if (left < 0.4) return 'rewrote'
  if (left >= 0.8 && newWords >= oldWords * 1.3) return 'added to'
  if (newWords <= oldWords * 0.75) return 'shortened'
  return 'reworded'
}

/** The longest run of `a` that appears in the same order in `b` (headings only, by name). */
function inOrder(a: string[], b: string[]): Set<string> {
  const t: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0))
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) t[i][j] = a[i] === b[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1])
  const keep = new Set<string>()
  for (let i = 0, j = 0; i < a.length && j < b.length;) {
    if (a[i] === b[j]) { keep.add(a[i]); i++; j++ } else if (t[i + 1][j] >= t[i][j + 1]) i++
    else j++
  }
  return keep
}

export function summarizeSectionChange(before: string, after: string): SectionChange {
  const b = parts(before)
  const a = parts(after)
  const countIn = (list: Part[]): Map<string, number> => { const m = new Map<string, number>(); for (const p of list) m.set(p.heading, (m.get(p.heading) ?? 0) + 1); return m }
  const bc = countIn(b)
  const ac = countIn(a)
  // A heading present once on each side is "the same section"; anything else is added or removed.
  const shared = new Set([...bc.keys()].filter((h) => bc.get(h) === 1 && ac.get(h) === 1))
  const gone = b.map((p, i) => ({ p, i })).filter(({ p }) => !shared.has(p.heading))
  const fresh = a.map((p, i) => ({ p, i })).filter(({ p }) => !shared.has(p.heading))
  // The same number of unmatched headings, each at the position its partner had among all headings: a rename.
  const renamed: { from: string; to: string }[] = []
  let removed = gone.map(({ p }) => p.heading)
  let added = fresh.map(({ p }) => p.heading)
  if (gone.length > 0 && gone.length === fresh.length && gone.every(({ i }, k) => i === fresh[k].i)) {
    for (let k = 0; k < gone.length; k++) renamed.push({ from: gone[k].p.heading, to: fresh[k].p.heading })
    removed = []
    added = []
  }
  const order = inOrder(b.map((p) => p.heading).filter((h) => shared.has(h)), a.map((p) => p.heading).filter((h) => shared.has(h)))
  const moved = [...shared].filter((h) => !order.has(h))
  const bodyOf = (list: Part[], h: string): string | undefined => list.find((p) => p.heading === h)?.body
  const reworded = [...shared].filter((h) => bodyOf(b, h) !== bodyOf(a, h))
  // Document order, as the writer reads it.
  const pos = (h: string): number => a.findIndex((p) => p.heading === h)
  const addedWithText = added.filter((h) => !!bodyOf(a, h))
  const how: Record<string, SectionEdit> = {}
  for (const h of reworded) how[h] = kindOfEdit(bodyOf(b, h) ?? '', bodyOf(a, h) ?? '')
  // A renamed section whose text changed too is a section reworded under its new name.
  for (const r of renamed) {
    const was = bodyOf(b, r.from) ?? ''
    const now = bodyOf(a, r.to) ?? ''
    if (was !== now) { reworded.push(r.to); how[r.to] = kindOfEdit(was, now) }
  }
  return { outline: { added, removed, renamed, moved: moved.sort((x, y) => pos(x) - pos(y)) }, addedWithText, reworded: reworded.sort((x, y) => pos(x) - pos(y)), how }
}

const SHOWN = 4

/** Marks a section name inside chat text, so the chat can show names in a colour instead of between quotation marks. Private-use characters: they never occur in real text. */
export const NAME_OPEN = '\uE000'
export const NAME_CLOSE = '\uE001'
const name = (h: string): string => `${NAME_OPEN}${h.length > 40 ? `${h.slice(0, 40)}…` : h}${NAME_CLOSE}`
const list = (names: string[]): string => `${names.slice(0, SHOWN).map(name).join(', ')}${names.length > SHOWN ? ` and ${names.length - SHOWN} more` : ''}`

/** The summary as lines for the chat: one for the outline (when it changed) and one for the wording. Empty when nothing changed. */
export function describeSectionChange(change: SectionChange): string {
  const o = change.outline
  const outline = [
    o.added.length > 0 ? `added ${list(o.added)}${change.addedWithText.length > 0 ? (change.addedWithText.length === o.added.length ? ', with text' : `, ${change.addedWithText.length} with text`) : ''}` : '',
    o.removed.length > 0 ? `removed ${list(o.removed)}` : '',
    o.renamed.length > 0 ? `renamed ${o.renamed.slice(0, SHOWN).map((r) => `${name(r.from)} → ${name(r.to)}`).join(', ')}${o.renamed.length > SHOWN ? ` and ${o.renamed.length - SHOWN} more` : ''}` : '',
    o.moved.length > 0 ? `moved ${list(o.moved)}` : '',
  ].filter(Boolean)
  const lines: string[] = []
  if (outline.length > 0) lines.push(`• Outline: ${outline.join('; ')}.`)
  // One line for each kind of edit, in the order the sections come, so "rewrote" is never said of a section that only had a word changed.
  const kinds: SectionEdit[] = ['rewrote', 'wrote', 'added to', 'shortened', 'reworded', 'cleared']
  for (const k of kinds) {
    const names = change.reworded.filter((h) => (change.how[h] ?? 'reworded') === k)
    if (names.length > 0) lines.push(`• ${k[0].toUpperCase()}${k.slice(1)}: ${list(names)}.`)
  }
  return lines.join('\n')
}

/**
 * The stretch of `after` that differs from `before`, found from the text both start and end with; null when nothing was added or changed
 * (a pure deletion leaves nothing to light). Used to light the passage a job has just written.
 */
export function changedRange(before: string, after: string): { start: number; end: number } | null {
  if (before === after) return null
  let start = 0
  const max = Math.min(before.length, after.length)
  while (start < max && before[start] === after[start]) start++
  let tail = 0
  while (tail < max - start && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++
  const end = after.length - tail
  return end > start ? { start, end } : null
}

/**
 * The passage to light after a job changed the text: the changed range, unless it is most of the text (a first draft, a full rewrite),
 * where lighting it would only tint the whole article and point at nothing.
 */
export function litRange(before: string, after: string, maxShare = 0.7): { start: number; end: number } | null {
  const r = changedRange(before, after)
  return r && (r.end - r.start) / Math.max(1, after.length) <= maxShare ? r : null
}
