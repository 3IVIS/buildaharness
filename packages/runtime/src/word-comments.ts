// The reviewers' comments in a Word (.docx) file, read from its own XML: who wrote each, what it says, and the text it is on. The caller
// unzips the file and passes `word/document.xml`, `word/comments.xml` and, when there is one, `word/commentsExtended.xml`. No DOM, no library.

export interface WordComment {
  author?: string
  text: string
  /** The words the comment is on, as they read in the document; absent for a comment placed at a point. */
  quote?: string
}

const ENTITY: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const decode = (s: string): string => s.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-z]+);/g, (all, e: string) => {
  if (e[0] !== '#') return ENTITY[e] ?? all
  const code = e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
  return code <= 0x10ffff ? String.fromCodePoint(code) : all
})
const attr = (tag: string, name: string): string | undefined => {
  const m = new RegExp(`\\s${name}="([^"]*)"`).exec(tag)
  return m ? decode(m[1]) : undefined
}

// A text run, a tab or break, a paragraph end, or a comment mark. Deleted text (w:delText) is not part of the document as it reads.
const TOKEN = /<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:(?:tab|br|cr)\b[^>]*\/>|<\/w:p>|<w:comment(RangeStart|RangeEnd)\b[^>]*>/g

/** For each comment id with a range, the text inside it. */
function ranges(documentXml: string): Map<string, string> {
  const open = new Map<string, string>()
  const done = new Map<string, string>()
  for (const m of documentXml.matchAll(TOKEN)) {
    if (m[2]) {
      const id = attr(m[0], 'w:id')
      if (id === undefined) continue
      if (m[2] === 'RangeStart') open.set(id, '')
      else if (open.has(id)) { done.set(id, open.get(id)!); open.delete(id) }
      continue
    }
    if (open.size === 0) continue
    const piece = m[1] !== undefined ? decode(m[1]) : ' '
    for (const [id, text] of open) open.set(id, text + piece)
  }
  return done
}

/** The comments of the file in order, without the ones marked resolved and the empty ones. */
export function readWordComments(documentXml: string, commentsXml: string, commentsExtendedXml = ''): WordComment[] {
  const resolved = new Set([...commentsExtendedXml.matchAll(/<w15:commentEx\b[^>]*>/g)].filter((m) => attr(m[0], 'w15:done') === '1').map((m) => attr(m[0], 'w15:paraId')))
  const quotes = ranges(documentXml)
  const out: WordComment[] = []
  for (const m of commentsXml.matchAll(/(<w:comment\s[^>]*>)([\s\S]*?)<\/w:comment>/g)) {
    const [, head, body] = m
    const paragraphs = [...body.matchAll(/<w:p\b[^>]*?(?:\/>|>)/g)]
    const lastId = paragraphs.length ? attr(paragraphs[paragraphs.length - 1][0], 'w14:paraId') : undefined
    if (lastId !== undefined && resolved.has(lastId)) continue
    let text = ''
    for (const t of body.matchAll(TOKEN)) text += t[1] !== undefined ? decode(t[1]) : t[0] === '</w:p>' ? '\n' : t[2] ? '' : ' '
    text = text.replace(/\n{2,}/g, '\n').trim()
    if (!text) continue
    const author = attr(head, 'w:author')?.trim()
    const quote = quotes.get(attr(head, 'w:id') ?? '')?.replace(/\s+/g, ' ').trim()
    out.push({ ...(author ? { author } : {}), text, ...(quote ? { quote } : {}) })
  }
  return out
}
