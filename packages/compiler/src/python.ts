// How the Python adapters turn values into text. The compilers are checked byte for byte against what those adapters
// generated (packages/compiler/fixtures/golden/), so these follow Python, not JavaScript, wherever the two differ.
//
// One difference cannot be reproduced: JSON `1.0` and `1` are the same number here, so a whole-number float written
// in a flow prints as `1` where Python printed `1.0`. Both mean the same in the generated code.

/** Python truthiness: empty strings, arrays and objects are false, like 0, null and false. */
export function truthy(value: unknown): boolean {
  if (Array.isArray(value)) return value.length > 0
  if (value !== null && typeof value === 'object') return Object.keys(value).length > 0
  return Boolean(value)
}

/** dict.get(key, fallback): the fallback only when the key is absent. */
export function get<T = unknown>(object: object | null | undefined, key: string, fallback: T): T {
  return object && Object.prototype.hasOwnProperty.call(object, key) ? ((object as Record<string, unknown>)[key] as T) : fallback
}

const escapeNonAscii = (text: string) => text.replace(/[\u007f-￿]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)

/** json.dumps with its defaults: a space after separators and non-ASCII written as escapes. */
export function dumps(value: unknown): string {
  if (value === null || value === undefined) return 'null'
  if (Array.isArray(value)) return `[${value.map(dumps).join(', ')}]`
  if (typeof value === 'object') return `{${Object.entries(value).map(([k, v]) => `${dumps(k)}: ${dumps(v)}`).join(', ')}}`
  if (typeof value === 'string') return escapeNonAscii(JSON.stringify(value))
  return String(value)
}

/** The escape repr() writes for a character Python calls unprintable. */
function unprintable(code: number): string {
  const hex = (width: number) => code.toString(16).padStart(width, '0')
  if (code < 0x100) return `\\x${hex(2)}`
  return code < 0x10000 ? `\\u${hex(4)}` : `\\U${hex(8)}`
}

function reprString(text: string): string {
  const quote = text.includes("'") && !text.includes('"') ? '"' : "'"
  let out = ''
  for (const c of text) {
    const code = c.codePointAt(0) as number
    if (c === '\\' || c === quote) out += `\\${c}`
    else if (c === '\n') out += '\\n'
    else if (c === '\r') out += '\\r'
    else if (c === '\t') out += '\\t'
    else if (c !== ' ' && /[\p{C}\p{Z}]/u.test(c)) out += unprintable(code)
    else out += c
  }
  return `${quote}${out}${quote}`
}

/** repr(): how Python writes a value as source text. */
export function repr(value: unknown): string {
  if (value === null || value === undefined) return 'None'
  if (value === true) return 'True'
  if (value === false) return 'False'
  if (typeof value === 'string') return reprString(value)
  if (Array.isArray(value)) return `[${value.map(repr).join(', ')}]`
  if (typeof value === 'object') return `{${Object.entries(value).map(([k, v]) => `${repr(k)}: ${repr(v)}`).join(', ')}}`
  return String(value)
}

/** str(): what an f-string writes. */
export function str(value: unknown): string {
  return typeof value === 'string' ? value : repr(value)
}

/** A table lookup that does not find names every object inherits, such as toString. */
export const lookup = <T>(table: Record<string, T>, key: string): T | undefined => (Object.prototype.hasOwnProperty.call(table, key) ? table[key] : undefined)

/** str.replace: every occurrence, with no special meaning for `$` in the replacement. */
export const replaceAll = (text: string, find: string, replacement: string) => text.split(find).join(replacement)

/** str.split(separator, 1). */
export function splitOnce(text: string, separator: string): [string, string] {
  const at = text.indexOf(separator)
  return at === -1 ? [text, ''] : [text.slice(0, at), text.slice(at + separator.length)]
}

const KEYWORDS = new Set(
  'False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield'.split(' '),
)

/** Whether generated Python can use this as a variable or attribute name. */
export const isName = (value: string): boolean => /^[\p{ID_Start}_]\p{ID_Continue}*$/u.test(value) && !KEYWORDS.has(value)
