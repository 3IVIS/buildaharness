// The article with its sources marked, for an export: a number after each backed claim and a list of the sources, built only from the claim
// links already kept (no model call, so it cannot invent a source). No node:* / DOM imports: the browser bundles it.
import { effectiveSourceStatus } from './article-rules.js'
import type { ArticleMeta, Source } from './article-model.js'

/** Where each cited claim ends in the text, and the sources it cites. */
function citations(markdown: string, meta: ArticleMeta): { at: number; sources: Source[] }[] {
  const out: { at: number; sources: Source[] }[] = []
  for (const claim of meta.claims) {
    const status = effectiveSourceStatus(claim, meta.sources)
    // A source that was checked and found not to back the claim is never cited for it.
    if (status === 'none' || status === 'not_supported' || status === 'contradicted') continue
    const checked = status === 'supported' || status === 'partly_supported'
    const sources = meta.links
      // A link Aielia only proposed, and no check has borne out, is not yet the writer's citation.
      .filter((l) => l.kind === 'supported_by' && l.from.id === claim.id && (checked || l.origin !== 'proposed'))
      .flatMap((l) => meta.sources.filter((s) => s.id === l.to.id && s.kind !== 'say_so'))
    if (sources.length === 0 || !claim.quote) continue
    // The quote nearest the recorded position: the text may have moved since it was recorded.
    let found = -1
    for (let i = markdown.indexOf(claim.quote); i >= 0; i = markdown.indexOf(claim.quote, i + 1)) {
      if (found < 0 || Math.abs(i - claim.position) < Math.abs(found - claim.position)) found = i
    }
    if (found >= 0) out.push({ at: found + claim.quote.length, sources })
  }
  return out.sort((a, b) => a.at - b.at)
}

const oneLine = (t: string): string => t.replace(/\s+/g, ' ').trim()

/** What a source is called in the list. */
function entry(s: Source): string {
  if (s.address) return /^https?:\/\//i.test(s.address) ? `<${s.address.replace(/[<>\s]/g, encodeURIComponent)}>` : oneLine(s.address)
  const text = oneLine(s.note || s.passage || 'Source without an address')
  return text.length > 100 ? `${text.slice(0, 100)}…` : text
}

/** How many sources an export with sources would list. */
export function citedSourceCount(markdown: string, meta: ArticleMeta): number {
  return new Set(citations(markdown, meta).flatMap((c) => c.sources.map((s) => s.id))).size
}

/** `footnotes` writes Markdown footnotes; otherwise numbers in brackets and a "Sources" list, which every format shows. */
export function markdownWithSources(markdown: string, meta: ArticleMeta, footnotes: boolean): string {
  const found = citations(markdown, meta)
  if (found.length === 0) return markdown
  const numbers = new Map<string, number>()
  const list: Source[] = []
  const marks = new Map<number, Set<number>>()
  for (const c of found) {
    const here = marks.get(c.at) ?? new Set<number>()
    for (const s of c.sources) {
      // Two records of one address are one entry.
      const key = s.address ?? s.id
      let n = numbers.get(key)
      if (n === undefined) { list.push(s); n = list.length; numbers.set(key, n) }
      here.add(n)
    }
    marks.set(c.at, here)
  }
  let text = markdown
  for (const [at, here] of [...marks].sort((a, b) => b[0] - a[0])) {
    const mark = [...here].sort((a, b) => a - b).map((n) => (footnotes ? `[^${n}]` : `[${n}]`)).join('')
    text = `${text.slice(0, at)}${mark}${text.slice(at)}`
  }
  const entries = list.map((s, i) => (footnotes ? `[^${i + 1}]: ${entry(s)}` : `${i + 1}. ${entry(s)}`)).join('\n')
  return `${text.replace(/\n*$/, '')}\n\n${footnotes ? '' : '## Sources\n\n'}${entries}\n`
}
