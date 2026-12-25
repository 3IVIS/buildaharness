/**
 * HTML to markdown for pulling a page in to edit: no DOM, so it runs in the shared code. It keeps the structure an article has (headings, paragraphs,
 * lists, quotes, code, links, emphasis) and drops what is not the article (scripts, styles, navigation, headers and footers outside the main text,
 * forms, comments). When the page has a <main> or <article>, only that is used. It is a reader, not a parser of every page on the web: odd markup
 * comes out as plain paragraphs.
 */

const DROPPED = ['script', 'style', 'noscript', 'template', 'svg', 'iframe', 'canvas', 'form', 'select', 'button', 'head']
const CHROME = ['nav', 'footer', 'aside']
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '—', ndash: '–', euro: '€', trade: '™', bull: '•', hellip: '…', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', copy: '©', times: '×' }
// The named codes of the accented letters and signs (U+00A1 to U+00FF, in order); case matters for these.
const LATIN1 = 'nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml'
LATIN1.split(' ').forEach((name, i) => {
  if (i > 0) ENTITIES[name] = String.fromCodePoint(160 + i)
})

function decode(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m
    }
    return ENTITIES[e] ?? ENTITIES[e.toLowerCase()] ?? m
  })
}

/** Removes every element named in `names` with its content (also nested copies of the same name). */
function dropElements(html: string, names: string[]): string {
  let out = html
  for (const n of names) {
    const re = new RegExp(`<${n}\\b[^>]*>[\\s\\S]*?</${n}\\s*>`, 'gi')
    let prev: string
    do {
      prev = out
      out = out.replace(re, '')
    } while (out !== prev)
    out = out.replace(new RegExp(`<${n}\\b[^>]*/?>`, 'gi'), '')
  }
  return out
}

const CHROME_ROLES = new Set(['navigation', 'banner', 'contentinfo', 'complementary', 'search'])
const CHROME_WORDS = new Set(['nav', 'navbar', 'navigation', 'navbox', 'ambox', 'sidebar', 'menu', 'breadcrumb', 'breadcrumbs', 'footer', 'cookie', 'cookies', 'skip', 'jump', 'toc', 'related', 'share', 'social', 'advert', 'ads', 'promo', 'newsletter', 'subscribe', 'popup', 'modal', 'comments', 'editsection', 'noprint', 'catlinks', 'pagination'])
const BLOCKS = new Set(['div', 'section', 'ul', 'ol', 'aside', 'table', 'span', 'a', 'li', 'p'])

function isChromeTag(attrs: string): boolean {
  const role = attr(attrs, 'role')?.toLowerCase()
  if (role && CHROME_ROLES.has(role)) return true
  const words = `${attr(attrs, 'class') ?? ''} ${attr(attrs, 'id') ?? ''}`.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
  return words.some((w) => CHROME_WORDS.has(w))
}

/**
 * Removes page furniture that is not in a semantic tag: elements with a navigation-like role or class word (menu, sidebar, breadcrumb, cookie banner,
 * skip link...), with everything inside. Nested tags of the same name are matched. An element that holds most of the page, or the page heading, is
 * never removed, so "with-sidebar" on the main column does not delete the article.
 */
function dropChrome(html: string): string {
  let out = html
  let from = 0
  for (let guard = 0; guard < 2000; guard++) {
    const open = /<([a-z][a-z0-9]*)\b([^>]*)>/gi
    open.lastIndex = from
    let hit: RegExpExecArray | null = null
    for (let m = open.exec(out); m; m = open.exec(out)) {
      if (BLOCKS.has(m[1].toLowerCase()) && !m[2].trimEnd().endsWith('/') && isChromeTag(m[2])) { hit = m; break }
    }
    if (!hit) break
    const name = hit[1].toLowerCase()
    const tokens = new RegExp(`<(/?)${name}\\b[^>]*>`, 'gi')
    tokens.lastIndex = hit.index + hit[0].length
    let depth = 1
    let end = -1
    for (let t = tokens.exec(out); t; t = tokens.exec(out)) {
      if (t[1] === '/') depth--
      else if (!t[0].trimEnd().endsWith('/>')) depth++
      if (depth === 0) { end = t.index + t[0].length; break }
    }
    if (end === -1) { from = hit.index + hit[0].length; continue }
    const body = out.slice(hit.index, end)
    if (body.length > out.length * 0.5 || /<h1\b/i.test(body)) { from = hit.index + hit[0].length; continue }
    out = out.slice(0, hit.index) + out.slice(end)
    from = hit.index
  }
  return out
}

function inner(html: string, name: string): string | undefined {
  const m = new RegExp(`<${name}\\b[^>]*>([\\s\\S]*)</${name}\\s*>`, 'i').exec(html)
  return m?.[1]
}

function attr(tag: string, name: string): string | undefined {
  const m = new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag)
  return m ? decode(m[2] ?? m[3] ?? m[4] ?? '') : undefined
}

/** True when the text is an HTML document or fragment (it has a structural tag near its start). */
export function looksLikeHtml(text: string): boolean {
  return /<(!doctype\s+html|html|body|head|article|main|section|p|h[1-6]|div|ul|ol|table)[\s>/]/i.test(text.slice(0, 3000))
}

/** A '>' inside a quoted attribute value is legal HTML but ends a tag for the readers below; it is written as an entity first. */
function quoteSafe(html: string): string {
  return html.replace(/<[a-zA-Z][^>"']*(?:(?:"[^"]*"|'[^']*')[^>"']*)*>/g, (tag) => tag.replace(/"[^"]*"|'[^']*'/g, (q) => q.replace(/>/g, '&gt;')))
}

/** More tags than any real article has: a page with this many is machine-made or hostile, and the readers below slow down badly on it. */
const MAX_TAGS = 8000

function tagCount(html: string): number {
  let n = 0
  for (let i = html.indexOf('<'); i !== -1; i = html.indexOf('<', i + 1)) n++
  return n
}

/** Tags that sit inside a word or a line: nothing is put where they were. */
const INLINE_TAGS = new Set(['a', 'abbr', 'b', 'em', 'font', 'i', 'mark', 'small', 'span', 'strong', 'sub', 'sup', 'u'])
/** Tags whose end (or, for a line break, the tag itself) ends a line. */
const LINE_TAGS = new Set(['div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'p', 'tr'])

/** What stands in the text where a tag was (`tag` is what follows its `<`, up to the `>`). */
function gapFor(tag: string): string {
  const closing = tag.startsWith('/')
  const name = (closing ? tag.slice(1) : tag).split(/[\s/]/, 1)[0]!.toLowerCase()
  if (name === 'br' || (closing && LINE_TAGS.has(name))) return '\n'
  return INLINE_TAGS.has(name) ? '' : ' '
}

/**
 * Text of HTML without its markup, entity codes decoded, in one pass over the string: for HTML that is read rather than edited (a mail
 * with no text part, a page too dense in tags for the structured reader). Nothing is left out but scripts, styles and comments.
 */
export function htmlToPlainText(html: string): string {
  const out: string[] = []
  const lowered = html.toLowerCase()
  let i = 0
  while (i < html.length) {
    const open = html.indexOf('<', i)
    if (open === -1) { out.push(html.slice(i)); break }
    out.push(html.slice(i, open))
    const lower = html.slice(open + 1, open + 9).toLowerCase()
    const skip = lower.startsWith('script') ? '</script' : lower.startsWith('style') ? '</style' : lower.startsWith('!--') ? '-->' : undefined
    if (skip) {
      const end = lowered.indexOf(skip, open)
      i = end === -1 ? html.length : html.indexOf('>', end) + 1 || html.length
      continue
    }
    const close = html.indexOf('>', open)
    out.push(close === -1 ? ' ' : gapFor(html.slice(open + 1, close)))
    i = close === -1 ? open + 1 : close + 1
  }
  return decode(out.join('')).replace(/[ \t\u00a0]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim()
}

/**
 * A table of data becomes a Markdown table. One used to lay a page out (a single column or row, long cells, lists or tables inside) is left
 * to be read as the text it holds.
 */
function dataTables(html: string): string {
  return html.replace(/<table\b[^>]*>((?:(?!<table\b)[\s\S])*?)<\/table\s*>/gi, (table: string, body: string) => {
    if (/<(ul|ol|h[1-6]|pre)\b/i.test(body) || body.includes('\u0000')) return table
    const rows = [...body.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr\s*>/gi)].map((row) =>
      [...row[1]!.matchAll(/<(td|th)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi)].map((cell) => cell[2]!.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().replace(/\|/g, '\\|')),
    ).filter((cells) => cells.length > 0)
    const width = Math.max(0, ...rows.map((r) => r.length))
    if (rows.length < 2 || width < 2 || rows.some((r) => r.length < 2 || r.some((c) => c.length > 200))) return table
    const line = (cells: string[]): string => `| ${Array.from({ length: width }, (_, i) => cells[i] ?? '').join(' | ')} |`
    return `\n\n${[line(rows[0]!), line(Array<string>(width).fill('---')), ...rows.slice(1).map(line)].join('\n')}\n\n`
  })
}

/** Marks each list item: numbered in a numbered list, a dash otherwise. */
function listItems(html: string): string {
  const lists: { numbered: boolean; next: number }[] = []
  return html.replace(/<(\/?)(ol|ul|li)\b([^>]*)>(\s*)/gi, (tag: string, closing: string, name: string, attrs: string, space: string) => {
    if (name.toLowerCase() === 'li') {
      if (closing) return tag
      const list = lists[lists.length - 1]
      return list?.numbered ? `\n${list.next++}. ` : '\n- '
    }
    if (closing) lists.pop()
    else lists.push({ numbered: name.toLowerCase() === 'ol', next: Number(attr(attrs, 'start') ?? 1) || 1 })
    return tag.slice(0, tag.length - space.length) + space
  })
}

export function htmlToMarkdown(html: string): string {
  if (tagCount(html) > MAX_TAGS) {
    const flat = htmlToPlainText(html)
    return flat ? `${flat}\n` : ''
  }
  let h = quoteSafe(html.replace(/<!--[\s\S]*?-->/g, ''))
  h = dropElements(h, DROPPED)
  const main = inner(h, 'main') ?? inner(h, 'article')
  h = main ?? inner(h, 'body') ?? h
  h = dropElements(h, CHROME)
  // A <header> is page furniture, unless it holds the article's own heading.
  h = h.replace(/<header\b[^>]*>[\s\S]*?<\/header\s*>/gi, (m) => (/<h1\b/i.test(m) ? m : ''))
  h = dropChrome(h)

  // Code blocks first, so their content is kept as written.
  const blocks: string[] = []
  h = h.replace(/<pre\b[^>]*>([\s\S]*?)<\/pre\s*>/gi, (_m, body: string) => {
    blocks.push('\n\n```\n' + decode(body.replace(/<[^>]+>/g, '')).replace(/\n+$/, '') + '\n```\n\n')
    return `\u0000${blocks.length - 1}\u0000`
  })

  // HTML treats line breaks and runs of spaces in the source as one space; real breaks come from tags. (Code blocks were taken out above.)
  h = h.replace(/\s+/g, ' ')
  h = listItems(h)
    .replace(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi, (_m, a: string, text: string) => {
      const href = attr(a, 'href')
      const label = text.replace(/<[^>]+>/g, '').trim()
      return href && label && !href.startsWith('#') && !href.toLowerCase().startsWith('javascript:') ? `[${label}](${href})` : label
    })
    .replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi, (_m, _t: string, x: string) => (x.trim() ? `**${x.trim()}**` : ''))
    .replace(/<(em|i)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi, (_m, _t: string, x: string) => (x.trim() ? `*${x.trim()}*` : ''))
    .replace(/<code\b[^>]*>([\s\S]*?)<\/code\s*>/gi, (_m, x: string) => (x.trim() ? `\`${x.replace(/<[^>]+>/g, '')}\`` : ''))
    .replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1\s*>/gi, (_m, n: string, x: string) => `\n\n${'#'.repeat(Number(n))} ${x.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()}\n\n`)
    .replace(/^[\s\S]*$/, dataTables)
    .replace(/<blockquote\b[^>]*>/gi, '\n\n> ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|section|ul|ol|table|tr|blockquote|figure|figcaption|dd|dt|dl)\s*>/gi, '\n\n')
    .replace(/<\/(td|th)\s*>/gi, ' | ')
    .replace(/<[^>]+>/g, '')

  // Whitespace is tidied before the code blocks go back, so their indentation stays as written.
  const text = decode(h)
    .replace(/[ \t]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/( \| )+\n/g, '\n')
    .replace(/^(- ?)+$/gm, '')
    .replace(/^\|( \|)*$/gm, '')
    .replace(/(^- .*)\n\n(?=- )/gm, '$1\n')
    .replace(/(^\d+\. .*)\n\n(?=\d+\. )/gm, '$1\n')
    .trim()
    .replace(/\u0000(\d+)\u0000/g, (_m, i: string) => blocks[Number(i)])
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return text ? `${text}\n` : ''
}

/** The page's own title from its <title>, with a trailing site name (after a pipe, dash or colon) removed; undefined when it has none. */
export function htmlTitle(html: string): string | undefined {
  const m = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(html.slice(0, 20_000))
  if (!m) return undefined
  const t = decode(m[1].replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim()
  const cut = t.split(/\s+[|–—-]\s+/)[0].trim()
  return cut || t || undefined
}
