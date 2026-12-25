/**
 * Part: a tree of items in and out of text files. A Markdown list (nested items, each with `key: value` lines under it) read and written, CSV
 * written, JSON read with the line of what is wrong, and fresh ids for what is brought in. It knows no app's keys or words: they are
 * parameters, and a refusal is a code with a line number. The text read is outside data and is only ever returned as strings.
 */

/** One `key: value` line. `key` is in lower case; `line` counts from 1 (0 when the field is built in code). */
export interface ListField {
  key: string
  value: string
  line?: number
}

export interface ListEntry {
  title: string
  /** 0 for a top-level item. */
  depth: number
  /** The `[ ]` / `[x]` box, when the item has one. */
  checked?: boolean
  fields: ListField[]
  line?: number
}

export interface MarkdownList {
  /** The `# …` line above the items. */
  heading?: string
  /** The `key: value` lines above the items. */
  header: ListField[]
  entries: ListEntry[]
}

export interface MarkdownListKeys {
  /** Keys allowed above the first item. */
  header: readonly string[]
  /** Keys allowed under an item. */
  item: readonly string[]
  /** An indented line under an item that is not a known key is kept as a field with this key. */
  text: string
}

export type MarkdownListRefusal = 'unreadable_line' | 'bad_indent'

export type MarkdownListRead = ({ ok: true } & MarkdownList) | { ok: false; line: number; reason: MarkdownListRefusal }

const escapeValue = (text: string): string => text.replace(/\r\n?/g, '\n').replace(/\\/g, '\\\\').replace(/\n/g, '\\n')
const unescapeValue = (text: string): string => text.replace(/\\([\\n])/g, (_, c: string) => (c === 'n' ? '\n' : '\\'))
const indentOf = (line: string): number => /^[ \t]*/.exec(line)![0].replace(/\t/g, '    ').length

const ITEM = /^(?:[-*+]|\d{1,9}[.)])(?:[ \t]+(.*))?$/
const BOX = /^\[([ xX])\](?:[ \t]+|$)/
const FIELD = /^([A-Za-z][A-Za-z ]*?)[ \t]*:(?:[ \t]+(.*))?$/

function fieldOf(text: string, keys: readonly string[], line: number): ListField | undefined {
  const match = FIELD.exec(text)
  const key = match?.[1]?.toLowerCase()
  return key !== undefined && keys.includes(key) ? { key, value: unescapeValue((match![2] ?? '').trim()), line } : undefined
}

export function readMarkdownList(text: string, keys: MarkdownListKeys): MarkdownListRead {
  const list: MarkdownList = { header: [], entries: [] }
  /** The indents of the open levels, outermost first. */
  const open: number[] = []
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n?|\n/)
  for (let i = 0; i < lines.length; i++) {
    const line = i + 1
    const content = lines[i]!.trim()
    if (!content) continue
    const indent = indentOf(lines[i]!)
    const item = ITEM.exec(content)
    if (item) {
      let closed = false
      while (open.length && indent < open[open.length - 1]!) {
        open.pop()
        closed = true
      }
      if (closed && indent !== open[open.length - 1]) return { ok: false, line, reason: 'bad_indent' }
      if (!open.length || indent > open[open.length - 1]!) open.push(indent)
      let title = item[1] ?? ''
      const box = BOX.exec(title)
      if (box) title = title.slice(box[0].length)
      list.entries.push({ title: unescapeValue(title.trim()), depth: open.length - 1, ...(box && { checked: box[1] !== ' ' }), fields: [], line })
      continue
    }
    const last = list.entries[list.entries.length - 1]
    if (last) {
      if (indent <= open[open.length - 1]!) return { ok: false, line, reason: 'unreadable_line' }
      last.fields.push(fieldOf(content, keys.item, line) ?? { key: keys.text, value: content, line })
      continue
    }
    // an untitled tree is written as a bare "#"
    const heading = /^#(?:[ \t]+(.*))?$/.exec(content)
    if (heading && list.heading === undefined && !list.header.length) {
      list.heading = unescapeValue((heading[1] ?? '').trim())
      continue
    }
    const field = fieldOf(content, keys.header, line)
    if (!field) return { ok: false, line, reason: 'unreadable_line' }
    list.header.push(field)
  }
  return { ok: true, ...list }
}

/** The text `readMarkdownList` reads back to the same list (titles and values trimmed). Keys must be ones the reader is given. */
export function writeMarkdownList(list: MarkdownList): string {
  const out: string[] = []
  const put = (indent: string, f: ListField) => out.push(`${indent}${f.key}: ${escapeValue(f.value)}`.trimEnd())
  if (list.heading !== undefined) out.push(`# ${escapeValue(list.heading)}`.trimEnd(), '')
  for (const f of list.header) put('', f)
  if (list.header.length) out.push('')
  for (const e of list.entries) {
    const indent = '  '.repeat(e.depth)
    const box = e.checked === undefined ? '' : e.checked ? '[x] ' : '[ ] '
    out.push(`${indent}- ${box}${escapeValue(e.title)}`.trimEnd())
    for (const f of e.fields) put(`${indent}  `, f)
  }
  return out.join('\n') + '\n'
}

/** The parent and place of each entry of a list with depths, as `work_tree` items with the ids given. */
export function treeFromDepths(depths: readonly number[], ids: readonly string[]): { id: string; parentId?: string; order: number }[] {
  const above: string[] = []
  const count = new Map<string | undefined, number>()
  return depths.map((depth, i) => {
    const id = ids[i]!
    above.length = Math.min(depth, above.length)
    const parentId = above[above.length - 1]
    const order = count.get(parentId) ?? 0
    count.set(parentId, order + 1)
    above.push(id)
    return { id, ...(parentId !== undefined && { parentId }), order }
  })
}

/**
 * Ids for what is brought in beside what is already there: each wanted id is kept when nobody has it, else `next` makes one from all the ids
 * in use. The result maps every wanted id to its id; none collides.
 */
export function freshIds(wanted: readonly string[], taken: Iterable<string>, next: (used: string[]) => string): Map<string, string> {
  const used = new Set(taken)
  const incoming = new Set(wanted)
  const out = new Map<string, string>()
  for (const id of wanted) {
    // A new id must also avoid the ids still to come, so that those can be kept.
    const given = used.has(id) ? next([...new Set([...used, ...incoming])]) : id
    used.add(given)
    out.set(id, given)
  }
  return out
}

/**
 * CSV (RFC 4180, CRLF). A text a spreadsheet would run as a formula (it starts with `=`, `+`, `-`, `@`, a tab or a return, and is not a
 * number) gets a leading apostrophe.
 */
export function writeCsv(columns: readonly string[], rows: readonly (readonly (string | number | undefined)[])[]): string {
  const cell = (value: string | number | undefined): string => {
    let text = value === undefined ? '' : String(value)
    if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text) && !/^[+-]?\d+(\.\d+)?$/.test(text)) text = `'${text}`
    return /[",\r\n]|^ | $/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
  }
  return [columns, ...rows].map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n'
}

/** Where a text stops being JSON: the offset of the first thing that cannot be there. Engines word this differently, so it is found here. */
function jsonErrorAt(text: string): number {
  const token = /\s*(?:([{}[\]:,])|("(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*")|(-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null))/y
  const closers: string[] = []
  let expect: 'value' | 'first_value' | 'key' | 'first_key' | 'colon' | 'next' = 'value'
  let at = 0
  for (;;) {
    token.lastIndex = at
    const found = token.exec(text)
    const start = at + /^\s*/.exec(text.slice(at))![0].length
    if (!found) return start
    const [, mark, string, scalar] = found
    const closing = mark !== undefined && mark === closers[closers.length - 1] && (expect === 'next' || expect === 'first_value' || expect === 'first_key')
    if (closing) {
      closers.pop()
      expect = 'next'
    } else if (expect === 'value' || expect === 'first_value') {
      if (mark === '{') {
        closers.push('}')
        expect = 'first_key'
      } else if (mark === '[') {
        closers.push(']')
        expect = 'first_value'
      } else if (string !== undefined || scalar !== undefined) expect = 'next'
      else return start
    } else if (expect === 'key' || expect === 'first_key') {
      if (string === undefined) return start
      expect = 'colon'
    } else if (expect === 'colon') {
      if (mark !== ':') return start
      expect = 'value'
    } else {
      if (mark !== ',' || !closers.length) return start
      expect = closers[closers.length - 1] === '}' ? 'key' : 'value'
    }
    at = token.lastIndex
  }
}

export type JsonTextRead = { ok: true; value: unknown } | { ok: false; line: number }

export function readJsonText(text: string): JsonTextRead {
  const clean = text.replace(/^\uFEFF/, '')
  try {
    return { ok: true, value: JSON.parse(clean) as unknown }
  } catch {
    return { ok: false, line: clean.slice(0, jsonErrorAt(clean)).split('\n').length }
  }
}
