/**
 * A Markdown text as a file to hand to someone: Markdown, HTML or Word (.docx). No DOM and no dependency, so any surface can use it. The Markdown
 * it reads is the part an article has: headings, paragraphs, lists (nested), quotes, code blocks, rules, simple tables, and bold, italic, strike,
 * code, links and images (kept as a link). Anything else stays as written text. HTML in the text is escaped, never passed through.
 */

export type Inline =
  | { type: 'text'; text: string; bold?: boolean; italic?: boolean; strike?: boolean; code?: boolean; href?: string }
  | { type: 'break' }

export type Block =
  | { type: 'heading'; level: number; content: Inline[] }
  | { type: 'paragraph'; content: Inline[] }
  | { type: 'list'; ordered: boolean; start: number; items: ListItem[] }
  | { type: 'quote'; blocks: Block[] }
  | { type: 'code'; text: string }
  | { type: 'rule' }
  | { type: 'table'; rows: Inline[][][] }

export interface ListItem {
  content: Inline[]
  children: Block[]
}

export type DocumentFormat = 'markdown' | 'word' | 'html'

export const DOCUMENT_FORMATS: readonly { id: DocumentFormat; label: string; extension: string; mime: string }[] = [
  { id: 'markdown', label: 'Markdown (.md)', extension: 'md', mime: 'text/markdown;charset=utf-8' },
  { id: 'word', label: 'Word (.docx)', extension: 'docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
  { id: 'html', label: 'Web page (.html)', extension: 'html', mime: 'text/html;charset=utf-8' },
]

export interface DocumentMeta {
  title?: string
  /** The program that made the file. */
  generator?: string
  /** True when a model wrote part of the text: the file then says so in its properties (not on the page). */
  aiGenerated?: boolean
}

export interface ExportedDocument {
  name: string
  mime: string
  data: string | Uint8Array
}

// ---- reading

const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*#*[ \t]*$/
const FENCE = /^ {0,3}(```+|~~~+)/
const RULE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/
const ITEM = /^([ \t]*)([-*+]|\d{1,9}[.)])(?:[ \t]+(.*))?$/
const QUOTE = /^ {0,3}>[ \t]?/
const TABLE_DIVIDER = /^[ \t]*\|?[ \t]*:?-+:?[ \t]*(\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/

const indentOf = (line: string): number => line.length - line.trimStart().length
const startsBlock = (line: string): boolean => HEADING.test(line) || FENCE.test(line) || RULE.test(line) || QUOTE.test(line) || ITEM.test(line)
const cells = (line: string): string[] => line.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map((c) => c.trim())

export function parseMarkdown(markdown: string): Block[] {
  return parseLines(markdown.replace(/\r\n?/g, '\n').split('\n'), 0)
}

function parseLines(lines: string[], depth: number): Block[] {
  const blocks: Block[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (!line.trim()) { i++; continue }
    const fence = FENCE.exec(line)
    if (fence) {
      const body: string[] = []
      for (i++; i < lines.length && !lines[i].trimStart().startsWith(fence[1]); i++) body.push(lines[i])
      i++
      blocks.push({ type: 'code', text: body.join('\n') })
      continue
    }
    const heading = HEADING.exec(line)
    if (heading) { blocks.push({ type: 'heading', level: heading[1].length, content: parseInline(heading[2] ?? '') }); i++; continue }
    if (RULE.test(line)) { blocks.push({ type: 'rule' }); i++; continue }
    if (QUOTE.test(line) && depth < 8) {
      const body: string[] = []
      for (; i < lines.length && lines[i].trim() && (QUOTE.test(lines[i]) || !startsBlock(lines[i])); i++) body.push(lines[i].replace(QUOTE, ''))
      blocks.push({ type: 'quote', blocks: parseLines(body, depth + 1) })
      continue
    }
    if (ITEM.test(line) && depth < 8) { i = parseList(lines, i, depth, blocks); continue }
    if (line.includes('|') && i + 1 < lines.length && lines[i + 1].includes('|') && TABLE_DIVIDER.test(lines[i + 1])) {
      const rows = [cells(line).map((c) => parseInline(c))]
      for (i += 2; i < lines.length && lines[i].trim() && lines[i].includes('|'); i++) rows.push(cells(lines[i]).map((c) => parseInline(c)))
      blocks.push({ type: 'table', rows })
      continue
    }
    const para = [line]
    for (i++; i < lines.length && lines[i].trim() && !startsBlock(lines[i]); i++) para.push(lines[i])
    // A line ending in two spaces or a backslash is a break; any other line end inside a paragraph is a space.
    const text = para.map((l, n) => (n === para.length - 1 ? l.trim() : / {2,}$|\\$/.test(l) ? `${l.trim().replace(/\\$/, '')}\n` : `${l.trim()} `)).join('')
    blocks.push({ type: 'paragraph', content: parseInline(text) })
  }
  return blocks
}

function parseList(lines: string[], from: number, depth: number, blocks: Block[]): number {
  const first = ITEM.exec(lines[from]) as RegExpExecArray
  const base = first[1].length
  const ordered = /\d/.test(first[2])
  const list: Block = { type: 'list', ordered, start: ordered ? parseInt(first[2], 10) : 1, items: [] }
  let i = from
  while (i < lines.length) {
    const m = ITEM.exec(lines[i])
    if (!m || m[1].length > base + 1 || m[1].length < base || /\d/.test(m[2]) !== ordered || RULE.test(lines[i])) break
    const text = [m[3] ?? '']
    const nested: string[] = []
    for (i++; i < lines.length; i++) {
      const l = lines[i]
      if (!l.trim()) {
        // A blank line stays in the item only when what follows is indented under it.
        const next = lines.slice(i + 1).find((x) => x.trim())
        if (next === undefined || indentOf(next) <= base + 1) break
        nested.push('')
      } else if (indentOf(l) > base + 1) nested.push(l)
      else if (!nested.length && !startsBlock(l)) text.push(l)
      else break
    }
    const cut = Math.min(...nested.filter((l) => l.trim()).map(indentOf))
    list.items.push({ content: parseInline(text.map((t) => t.trim()).join(' ').trim()), children: nested.length ? parseLines(nested.map((l) => l.slice(cut)), depth + 1) : [] })
    // Blank lines between items do not end the list.
    let next = i
    while (next < lines.length && !lines[next].trim()) next++
    if (next < lines.length && ITEM.exec(lines[next])?.[1].length === base) i = next
  }
  blocks.push(list)
  return i
}

type Style = { bold?: boolean; italic?: boolean; strike?: boolean; href?: string }

// Characters XML 1.0 cannot hold; a document with one of them does not open.
const clean = (t: string): string => t.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')

/** Only addresses that are safe to follow from a document: web, mail, or a relative one. */
const safeHref = (raw: string): string | undefined => {
  // The scheme is read as a browser reads it: the characters `clean` drops later, and any control or space, cannot hide it.
  const href = clean(raw)
  const read = href.replace(/[\u0000-\u0020]/g, '')
  return /^(https?:|mailto:)/i.test(read) || !/^[a-z][a-z0-9+.-]*:/i.test(read) ? href : undefined
}

const SPECIAL = /\\([\\`*_{}[\]()#+\-.!~|<>])|(`+)([\s\S]*?[^`])\2(?!`)|(!?)\[((?:\\.|[^\]\\]|\[[^\]]*\])*)\]\(\s*<?((?:\([^()\s]*\)|[^()\s>])*)>?(?:\s+"[^"]*")?\s*\)|<((?:https?:\/\/|mailto:)[^\s<>]+)>|(\*\*|__)(?=\S)([\s\S]*?\S)\8|~~(?=\S)([\s\S]*?\S)~~|\*(?=[^\s*])([\s\S]*?[^\s*])\*(?!\*)|(?<![\p{L}\p{N}])_(?=[^\s_])([\s\S]*?[^\s_])_(?![\p{L}\p{N}])|\n/u

export function parseInline(text: string, style: Style = {}): Inline[] {
  const out: Inline[] = []
  const plain = (t: string, extra: { code?: boolean } = {}): void => {
    if (!t) return
    const last = out[out.length - 1]
    const run: Inline = { type: 'text', text: t, ...style, ...extra }
    // Neighbouring runs of one style are one run.
    if (last?.type === 'text' && !last.code && !extra.code && last.bold === style.bold && last.italic === style.italic && last.strike === style.strike && last.href === style.href) last.text += t
    else out.push(run)
  }
  const inside = (t: string, extra: Style): void => { for (const x of parseInline(t, { ...style, ...extra })) out.push(x) }
  let rest = text
  for (let m = SPECIAL.exec(rest); m; m = SPECIAL.exec(rest)) {
    plain(rest.slice(0, m.index))
    rest = rest.slice(m.index + m[0].length)
    if (m[1] !== undefined) plain(m[1])
    else if (m[2] !== undefined) plain(m[3].replace(/^ (.*) $/, '$1'), { code: true })
    else if (m[5] !== undefined) {
      const href = safeHref(m[6])
      inside(m[5] || m[6], href ? { href } : {})
    } else if (m[7] !== undefined) inside(m[7], { href: m[7] })
    else if (m[8] !== undefined) inside(m[9], { bold: true })
    else if (m[10] !== undefined) inside(m[10], { strike: true })
    else if (m[11] !== undefined) inside(m[11], { italic: true })
    else if (m[12] !== undefined) inside(m[12], { italic: true })
    else out.push({ type: 'break' })
  }
  plain(rest)
  return out
}

/**
 * Text that is not Markdown (mail, a title someone typed) as Markdown that shows it as written: nothing in it becomes a heading, a list,
 * a table or a link, and each line stays a line.
 */
export function escapeMarkdownText(text: string): string {
  return text.replace(/\r\n?/g, '\n').split('\n').map((line) => (line.trim() ? `${line.trim().replace(/[\\`*_{}[\]()#+\-.!~|<>]/g, '\\$&')}  ` : '')).join('\n')
}

// ---- HTML

const esc = (t: string): string => clean(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

function inlineHtml(content: Inline[]): string {
  return content.map((x) => {
    if (x.type === 'break') return '<br>'
    let h = esc(x.text)
    if (x.code) h = `<code>${h}</code>`
    if (x.italic) h = `<em>${h}</em>`
    if (x.bold) h = `<strong>${h}</strong>`
    if (x.strike) h = `<del>${h}</del>`
    return x.href ? `<a href="${esc(x.href)}">${h}</a>` : h
  }).join('')
}

function blocksHtml(blocks: Block[]): string {
  return blocks.map((b) => {
    switch (b.type) {
      case 'heading': return `<h${b.level}>${inlineHtml(b.content)}</h${b.level}>`
      case 'paragraph': return `<p>${inlineHtml(b.content)}</p>`
      case 'code': return `<pre><code>${esc(b.text)}</code></pre>`
      case 'rule': return '<hr>'
      case 'quote': return `<blockquote>\n${blocksHtml(b.blocks)}\n</blockquote>`
      case 'table': return `<table>\n${b.rows.map((r, n) => `<tr>${r.map((c) => (n === 0 ? `<th>${inlineHtml(c)}</th>` : `<td>${inlineHtml(c)}</td>`)).join('')}</tr>`).join('\n')}\n</table>`
      case 'list': {
        const tag = b.ordered ? 'ol' : 'ul'
        return `<${tag}${b.ordered && b.start !== 1 ? ` start="${b.start}"` : ''}>\n${b.items.map((i) => `<li>${inlineHtml(i.content)}${i.children.length ? `\n${blocksHtml(i.children)}\n` : ''}</li>`).join('\n')}\n</${tag}>`
      }
    }
  }).join('\n')
}

export interface PreviewBlock {
  /** Where the block starts in the Markdown, so a click on it can go there. */
  start: number
  /** The block as HTML: text is escaped and unsafe link schemes are dropped, as in `markdownToHtml`. */
  html: string
}

/** The text cut into top-level blocks, each with its own HTML, for a formatted preview a reader can click back into. */
export function markdownBlocks(markdown: string): PreviewBlock[] {
  const chunks: { start: number; lines: string[] }[] = []
  let at = 0
  let open: { start: number; lines: string[] } | undefined
  let fence: string | undefined
  let blanks: string[] = []
  for (const line of markdown.split('\n')) {
    const start = at
    at += line.length + 1
    if (fence) {
      open!.lines.push(line)
      const close = FENCE.exec(line)
      if (close && close[1][0] === fence[0] && close[1].length >= fence.length && !line.slice(close[0].length).trim()) fence = undefined
      continue
    }
    if (!line.trim()) { if (open) blanks.push(line); continue }
    // A blank line ends a block, except before an indented line (part of a list item) or the next item of the same list.
    const carries = open && blanks.length > 0 && (/^[ \t]{2,}/.test(line) || (ITEM.test(line) && ITEM.test(open.lines[0])))
    if (!open || (blanks.length > 0 && !carries) || (HEADING.test(line) && blanks.length === 0)) {
      open = { start, lines: [] }
      chunks.push(open)
    } else open.lines.push(...blanks)
    blanks = []
    open.lines.push(line)
    fence = FENCE.exec(line)?.[1]
  }
  return chunks.map((c) => ({ start: c.start, html: blocksHtml(parseMarkdown(c.lines.join('\n'))) }))
}

const PAGE_STYLE = 'body{max-width:42rem;margin:2rem auto;padding:0 1rem;font:1.05rem/1.6 Georgia,serif}pre{overflow:auto;padding:.8rem;background:#f4f4f4}blockquote{margin-left:0;padding-left:1rem;border-left:3px solid #ccc;color:#555}table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:.3rem .6rem;text-align:left}'
// A paste takes these rules into another document, so there is no font or page layout (the text takes the size of where it lands)
// and no rem, which the browser's paste reads as next to nothing.
const CLIPBOARD_STYLE = 'pre{padding:12px;background:#f4f4f4}blockquote{margin-left:0;padding-left:16px;border-left:3px solid #ccc;color:#555}table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:4px 8px;text-align:left}'

function htmlDocument(markdown: string, meta: DocumentMeta, style: string): string {
  const head = [
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    ...(meta.generator ? [`<meta name="generator" content="${esc(meta.generator)}">`] : []),
    ...(meta.aiGenerated ? ['<meta name="ai-generated" content="true">'] : []),
    `<title>${esc(meta.title || 'Document')}</title>`,
    `<style>${style}</style>`,
  ]
  return `<!doctype html>\n<html>\n<head>\n${head.join('\n')}\n</head>\n<body>\n${blocksHtml(parseMarkdown(markdown))}\n</body>\n</html>\n`
}

/** A whole HTML page with its own small stylesheet, readable on its own. */
export function markdownToHtml(markdown: string, meta: DocumentMeta = {}): string {
  return htmlDocument(markdown, meta, PAGE_STYLE)
}

/** The same page for the clipboard: pasted text keeps its structure and takes the size and face of the place it is pasted into. */
export function markdownToClipboardHtml(markdown: string, meta: DocumentMeta = {}): string {
  return htmlDocument(markdown, meta, CLIPBOARD_STYLE)
}

// ---- Word

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'

interface DocxState {
  links: string[]
  /** One entry per list in the text, so each numbered list counts from its own start. */
  lists: { ordered: boolean; start: number; level: number }[]
}

interface ParaStyle { style?: string; num?: { id: number; level: number }; indent?: number }

function runXml(x: Inline, linked: boolean): string {
  if (x.type === 'break') return '<w:r><w:br/></w:r>'
  const props = [linked ? '<w:rStyle w:val="Hyperlink"/>' : '', x.code ? '<w:rStyle w:val="CodeChar"/>' : '', x.bold ? '<w:b/>' : '', x.italic ? '<w:i/>' : '', x.strike ? '<w:strike/>' : ''].join('')
  return `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ''}<w:t xml:space="preserve">${esc(x.text)}</w:t></w:r>`
}

function paraXml(content: Inline[], state: DocxState, p: ParaStyle = {}): string {
  let runs = ''
  for (let i = 0; i < content.length; ) {
    const x = content[i]
    if (x.type === 'text' && x.href) {
      const href = x.href
      let inner = ''
      for (; i < content.length; i++) {
        const y = content[i]
        if (y.type !== 'text' || y.href !== href) break
        inner += runXml(y, true)
      }
      // A relative address means nothing inside a Word file, so it stays as styled text.
      if (!/^(https?:|mailto:)/i.test(href)) { runs += inner; continue }
      state.links.push(href)
      runs += `<w:hyperlink r:id="link${state.links.length}">${inner}</w:hyperlink>`
    } else { runs += runXml(x, false); i++ }
  }
  const props = [p.style ? `<w:pStyle w:val="${p.style}"/>` : '', p.num ? `<w:numPr><w:ilvl w:val="${p.num.level}"/><w:numId w:val="${p.num.id}"/></w:numPr>` : '', p.indent ? `<w:ind w:left="${p.indent}"/>` : ''].join('')
  return `<w:p>${props ? `<w:pPr>${props}</w:pPr>` : ''}${runs}</w:p>`
}

function blocksXml(blocks: Block[], state: DocxState, inQuote = 0, listLevel = 0): string {
  const quoted: ParaStyle = inQuote ? { style: 'Quote', indent: 720 * inQuote } : {}
  return blocks.map((b) => {
    switch (b.type) {
      case 'heading': return paraXml(b.content, state, { style: `Heading${b.level}` })
      case 'paragraph': return paraXml(b.content, state, listLevel ? { indent: 720 * listLevel } : quoted)
      case 'code': return b.text.split('\n').map((l) => paraXml([{ type: 'text', text: l }], state, { style: 'Code' })).join('')
      case 'rule': return '<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="999999"/></w:pBdr></w:pPr></w:p>'
      case 'quote': return blocksXml(b.blocks, state, inQuote + 1, listLevel)
      case 'table': {
        const width = Math.max(...b.rows.map((r) => r.length))
        const border = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((s) => `<w:${s} w:val="single" w:sz="4" w:color="999999"/>`).join('')
        const rows = b.rows.map((r, n) => `<w:tr>${Array.from({ length: width }, (_x, c) => `<w:tc>${paraXml((r[c] ?? []).map((x) => (n === 0 && x.type === 'text' ? { ...x, bold: true } : x)), state)}</w:tc>`).join('')}</w:tr>`)
        return `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/><w:tblBorders>${border}</w:tblBorders></w:tblPr><w:tblGrid>${'<w:gridCol/>'.repeat(width)}</w:tblGrid>${rows.join('')}</w:tbl><w:p/>`
      }
      case 'list': {
        const level = Math.min(listLevel, 8)
        state.lists.push({ ordered: b.ordered, start: b.start, level })
        const id = state.lists.length
        return b.items.map((i) => paraXml(i.content, state, { style: 'ListParagraph', num: { id, level } }) + blocksXml(i.children, state, inQuote, listLevel + 1)).join('')
      }
    }
  }).join('')
}

function stylesXml(): string {
  const style = (id: string, name: string, pPr: string, rPr: string): string => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ''}${rPr ? `<w:rPr>${rPr}</w:rPr>` : ''}</w:style>`
  const sizes = [36, 30, 26, 24, 22, 22]
  const headings = sizes.map((sz, n) => style(`Heading${n + 1}`, `heading ${n + 1}`, `<w:keepNext/><w:spacing w:before="240" w:after="120"/><w:outlineLvl w:val="${n}"/>`, `<w:b/><w:sz w:val="${sz}"/>`))
  const mono = '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:sz w:val="20"/>'
  return `${XML}<w:styles xmlns:w="${W}"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="259" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>${headings.join('')}${style('ListParagraph', 'List Paragraph', '<w:spacing w:after="60"/>', '')}${style('Quote', 'Quote', '<w:ind w:left="720"/>', '<w:i/><w:color w:val="555555"/>')}${style('Code', 'Code', '<w:spacing w:after="0" w:line="240" w:lineRule="auto"/>', mono)}<w:style w:type="character" w:styleId="CodeChar"><w:name w:val="Code Char"/><w:rPr>${mono}</w:rPr></w:style><w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="0563C1"/><w:u w:val="single"/></w:rPr></w:style></w:styles>`
}

function numberingXml(lists: DocxState['lists']): string {
  const levels = (ordered: boolean, start: number): string => Array.from({ length: 9 }, (_x, l) => `<w:lvl w:ilvl="${l}"><w:start w:val="${start}"/><w:numFmt w:val="${ordered ? (['decimal', 'lowerLetter', 'lowerRoman'][l % 3]) : 'bullet'}"/><w:lvlText w:val="${ordered ? `%${l + 1}.` : '•'}"/><w:pPr><w:ind w:left="${720 * (l + 1)}" w:hanging="360"/></w:pPr></w:lvl>`).join('')
  const abstracts = lists.map((l, n) => `<w:abstractNum w:abstractNumId="${n}">${levels(l.ordered, l.start)}</w:abstractNum>`)
  const nums = lists.map((_l, n) => `<w:num w:numId="${n + 1}"><w:abstractNumId w:val="${n}"/></w:num>`)
  return `${XML}<w:numbering xmlns:w="${W}">${abstracts.join('')}${nums.join('')}</w:numbering>`
}

/** A Word document: the parts Word needs, zipped. */
export function markdownToDocx(markdown: string, meta: DocumentMeta = {}): Uint8Array {
  const state: DocxState = { links: [], lists: [] }
  const body = blocksXml(parseMarkdown(markdown), state)
  const type = (part: string, kind: string): string => `<Override PartName="/${part}" ContentType="application/vnd.openxmlformats-${kind}+xml"/>`
  const rel = (id: string, kind: string, target: string, external = false): string => `<Relationship Id="${id}" Type="${kind}" Target="${esc(target)}"${external ? ' TargetMode="External"' : ''}/>`
  const rels = (items: string[]): string => `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items.join('')}</Relationships>`
  const core = [
    `<dc:title>${esc(meta.title || 'Document')}</dc:title>`,
    meta.generator ? `<dc:creator>${esc(meta.generator)}</dc:creator>` : '',
    meta.aiGenerated ? '<dc:description>Generated in part with AI.</dc:description><cp:keywords>ai-generated</cp:keywords>' : '',
  ].join('')
  return zip([
    ['[Content_Types].xml', `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${type('word/document.xml', 'officedocument.wordprocessingml.document.main')}${type('word/styles.xml', 'officedocument.wordprocessingml.styles')}${type('word/numbering.xml', 'officedocument.wordprocessingml.numbering')}${type('docProps/core.xml', 'package.core-properties')}</Types>`],
    ['_rels/.rels', rels([rel('rId1', `${R}/officeDocument`, 'word/document.xml'), rel('rId2', 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties', 'docProps/core.xml')])],
    ['docProps/core.xml', `${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/">${core}</cp:coreProperties>`],
    ['word/_rels/document.xml.rels', rels([rel('rId1', `${R}/styles`, 'styles.xml'), rel('rId2', `${R}/numbering`, 'numbering.xml'), ...state.links.map((l, n) => rel(`link${n + 1}`, `${R}/hyperlink`, l, true))])],
    ['word/styles.xml', stylesXml()],
    ['word/numbering.xml', numberingXml(state.lists)],
    ['word/document.xml', `${XML}<w:document xmlns:w="${W}" xmlns:r="${R}"><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`],
  ])
}

// ---- zip (stored, not compressed: a text document is small, and this needs no library)

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_x, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})

function crc32(data: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function zip(files: [string, string][]): Uint8Array {
  const encoder = new TextEncoder()
  const locals: Uint8Array[] = []
  const directory: Uint8Array[] = []
  let offset = 0
  for (const [path, text] of files) {
    const name = encoder.encode(path)
    const data = encoder.encode(text)
    const crc = crc32(data)
    const local = new Uint8Array(30 + name.length + data.length)
    const l = new DataView(local.buffer)
    l.setUint32(0, 0x04034b50, true)
    l.setUint16(4, 20, true)
    l.setUint16(6, 0x0800, true)
    l.setUint16(12, 33, true) // 1 January 1980: the same text gives the same file
    l.setUint32(14, crc, true)
    l.setUint32(18, data.length, true)
    l.setUint32(22, data.length, true)
    l.setUint16(26, name.length, true)
    local.set(name, 30)
    local.set(data, 30 + name.length)
    const entry = new Uint8Array(46 + name.length)
    const e = new DataView(entry.buffer)
    e.setUint32(0, 0x02014b50, true)
    e.setUint16(4, 20, true)
    entry.set(local.subarray(4, 30), 6)
    e.setUint32(42, offset, true)
    entry.set(name, 46)
    locals.push(local)
    directory.push(entry)
    offset += local.length
  }
  const size = directory.reduce((n, d) => n + d.length, 0)
  const end = new Uint8Array(22)
  const d = new DataView(end.buffer)
  d.setUint32(0, 0x06054b50, true)
  d.setUint16(8, files.length, true)
  d.setUint16(10, files.length, true)
  d.setUint32(12, size, true)
  d.setUint32(16, offset, true)
  const out = new Uint8Array(offset + size + end.length)
  let at = 0
  for (const part of [...locals, ...directory, end]) { out.set(part, at); at += part.length }
  return out
}

// ---- one call

/** A file name from a title: the characters a file system refuses are left out. */
export const documentFileName = (title: string | undefined): string => clean(title ?? '').replace(/[\\/:*?"<>|\n\r\t]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+/, '').slice(0, 80) || 'document'

/** The Markdown text as a file of the asked format, named after `name` (or the title). */
export function exportDocument(format: DocumentFormat, markdown: string, meta: DocumentMeta & { name?: string } = {}): ExportedDocument {
  const f = DOCUMENT_FORMATS.find((x) => x.id === format) as (typeof DOCUMENT_FORMATS)[number]
  const name = `${documentFileName(meta.name || meta.title)}.${f.extension}`
  if (format === 'word') return { name, mime: f.mime, data: markdownToDocx(markdown, meta) }
  if (format === 'html') return { name, mime: f.mime, data: markdownToHtml(markdown, meta) }
  const mark = meta.aiGenerated ? `\n<!-- ai-generated: true${meta.generator ? `; generator: ${meta.generator.replace(/--/g, '-')}` : ''} -->\n` : ''
  return { name, mime: f.mime, data: `${markdown.replace(/\n*$/, '\n')}${mark}` }
}
