/**
 * A long document is kept whole and only the passages that matter to a question are sent to a model. The choice is retrieval, not a reading of
 * what the person means: passages are ranked by the words they share with the question (BM25), the opening of each document is always
 * included, and what room is left is filled with passages spread across the documents, so a question that matches nothing ("summarise this")
 * still sees a sample of the whole. It cannot find a paraphrase or a translation of the question's words. Every passage is wrapped as untrusted. Pure.
 */
import { defangUntrustedTags, wrapUntrusted } from './untrusted'

export interface LongDocument {
  name: string
  text: string
}

export const PASSAGE_CHARS = 2000
export const DEFAULT_PASSAGE_BUDGET_CHARS = 40_000

/** Pieces of at most `size` characters, cut after a blank line, a line or a sentence where one is near the end; joined they are the text again. */
export function splitPassages(text: string, size: number = PASSAGE_CHARS): string[] {
  const out: string[] = []
  let at = 0
  while (text.length - at > size) {
    const window = text.slice(at, at + size)
    const least = size / 2
    const cut = ['\n\n', '\n', '. ', ' '].map((mark) => { const i = window.lastIndexOf(mark); return i >= least ? i + mark.length : 0 }).find((n) => n > 0) ?? size
    out.push(text.slice(at, at + cut))
    at += cut
  }
  if (at < text.length) out.push(text.slice(at))
  return out
}

// Scripts written without spaces between words are matched by pairs of characters.
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]+/gu

function terms(text: string): string[] {
  const plain = text.toLowerCase().normalize('NFKD').replace(/\p{M}+/gu, '')
  const pairs = (plain.match(UNSPACED) ?? []).flatMap((run) => (run.length < 2 ? [run] : Array.from({ length: run.length - 1 }, (_, i) => run.slice(i, i + 2))))
  const words = plain.replace(UNSPACED, ' ').match(/[\p{L}\p{N}]+/gu) ?? []
  // A plural counts as its singular; single letters say nothing.
  return [...words.filter((w) => w.length > 1 || /\d/.test(w)).map((w) => (w.length > 4 && w.endsWith('s') ? w.slice(0, -1) : w)), ...pairs]
}

/** 0..n-1 ordered so that any first few are spread over the whole: the last, the middle, the quarters, and so on. */
function spread(n: number): number[] {
  const seen = new Set<number>()
  for (let parts = 1; seen.size < n; parts *= 2) for (let i = parts; i > 0; i--) seen.add(Math.min(n - 1, Math.floor((i * (n - 1)) / parts)))
  return [...seen]
}

/**
 * Which passages of each document to send, as indexes in reading order. `questions` is newest first; an older one counts half as much each step,
 * so a follow-up ("and the second one?") still finds what was being talked about. The opening of every document is kept even over the budget.
 */
export function pickPassages(documents: readonly (readonly string[])[], questions: readonly string[], budget: number = DEFAULT_PASSAGE_BUDGET_CHARS): number[][] {
  const all = documents.flatMap((passages, doc) => passages.map((text, at) => ({ doc, at, text })))
  if (all.reduce((n, p) => n + p.text.length, 0) <= budget) return documents.map((passages) => passages.map((_, i) => i))

  const weight = new Map<string, number>()
  questions.slice(0, 3).forEach((q, age) => { for (const t of terms(q)) weight.set(t, Math.max(weight.get(t) ?? 0, 0.5 ** age)) })
  const counts = all.map((p) => {
    const found = new Map<string, number>()
    let length = 0
    for (const t of terms(p.text)) { length++; if (weight.has(t)) found.set(t, (found.get(t) ?? 0) + 1) }
    return { found, length }
  })
  const average = counts.reduce((n, c) => n + c.length, 0) / all.length || 1
  const inPassages = new Map<string, number>()
  for (const c of counts) for (const t of c.found.keys()) inPassages.set(t, (inPassages.get(t) ?? 0) + 1)
  const scores = counts.map(({ found, length }) => {
    let score = 0
    for (const [t, f] of found) {
      const n = inPassages.get(t) as number
      // A word that is in most passages does not tell one from another.
      if (all.length >= 4 && n > all.length / 2) continue
      score += (weight.get(t) as number) * Math.log(1 + (all.length - n + 0.5) / (n + 0.5)) * ((f * 2.2) / (f + 1.2 * (0.25 + (0.75 * length) / average)))
    }
    return score
  })

  const chosen = new Set<number>()
  let used = 0
  const take = (i: number, always = false): void => {
    const p = all[i]
    if (!p || chosen.has(i) || (!always && used + p.text.length > budget)) return
    chosen.add(i)
    used += p.text.length
  }
  all.forEach((p, i) => { if (p.at === 0) take(i, true) })
  const ranked = scores.map((s, i) => ({ s, i })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s || a.i - b.i)
  ranked.forEach(({ i }, rank) => {
    take(i)
    // An answer often runs on past the best passages.
    if (rank < 3 && all[i + 1]?.doc === all[i]!.doc) take(i + 1)
  })
  for (const i of spread(all.length)) take(i)

  return documents.map((_, doc) => [...chosen].filter((i) => all[i]!.doc === doc).map((i) => all[i]!.at).sort((a, b) => a - b))
}

/** The chosen passages as text for a model, with what was left out said plainly. */
export function renderDocumentPassages(documents: readonly LongDocument[], questions: readonly string[], budget: number = DEFAULT_PASSAGE_BUDGET_CHARS): string {
  if (documents.length === 0) return ''
  const split = documents.map((d) => splitPassages(d.text))
  const picked = pickPassages(split, questions, budget)
  return documents.map((d, doc) => {
    const passages = split[doc]!
    const shown = picked[doc]!
    const whole = shown.length === passages.length
    const head = `Long file "${defangUntrustedTags(d.name)}" (${d.text.length.toLocaleString('en-US')} characters). ${whole ? 'All of it follows.' : `Only ${shown.length} of its ${passages.length} parts follow, chosen for this message; the others are not in view. If the answer is not in these, say that you only saw parts of the file and ask for the section or words to look for; do not say the file does not contain it.`}`
    const body = shown.map((i) => `--- part ${i + 1} of ${passages.length} ---\n${passages[i]}`).join('\n')
    return `${head}\n${wrapUntrusted(body)}`
  }).join('\n\n')
}
