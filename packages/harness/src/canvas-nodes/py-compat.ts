// The few Python behaviours the generated harness-node code relies on, so the TypeScript node functions read a flow
// state the way `state.get(...)`, `x or y`, `str(x)` and `float(x)` do. JSON cannot tell 1 from 1.0, so a float that
// is a whole number prints like an int (the one place `str()`/`repr()` of a value from JSON can differ).

export const isPlainObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** Python truthiness: None, False, 0, '', [] and {} are falsy. */
export function pyTruthy(v: unknown): boolean {
  if (v === null || v === undefined || v === false || v === 0 || v === '') return false
  if (Array.isArray(v)) return v.length > 0
  if (isPlainObject(v)) return Object.keys(v).length > 0
  return true
}

/** `a or b`. */
export const pyOr = <A, B>(a: A, b: B): A | B => (pyTruthy(a) ? a : b)

/** `d.get(key, fallback)`: the fallback only when the key is absent (a present null stays null). */
export function pyGet(d: unknown, key: string, fallback: unknown = null): unknown {
  return isPlainObject(d) && Object.prototype.hasOwnProperty.call(d, key) ? d[key] : fallback
}

function reprString(s: string): string {
  const quote = s.includes("'") && !s.includes('"') ? '"' : "'"
  let out = ''
  for (const ch of s) {
    if (ch === '\\') out += '\\\\'
    else if (ch === '\n') out += '\\n'
    else if (ch === '\r') out += '\\r'
    else if (ch === '\t') out += '\\t'
    else if (ch === quote) out += `\\${ch}`
    else out += ch
  }
  return quote + out + quote
}

export function pyRepr(v: unknown): string {
  if (v === null || v === undefined) return 'None'
  if (v === true) return 'True'
  if (v === false) return 'False'
  if (typeof v === 'number') return String(v)
  if (typeof v === 'string') return reprString(v)
  if (Array.isArray(v)) return `[${v.map(pyRepr).join(', ')}]`
  if (isPlainObject(v)) return `{${Object.entries(v).map(([k, x]) => `${reprString(k)}: ${pyRepr(x)}`).join(', ')}}`
  return String(v)
}

/** `str(x)`. */
export const pyStr = (v: unknown): string => (typeof v === 'string' ? v : pyRepr(v))

/** `float(x)`: numbers, booleans and numeric strings; anything else raises, as Python does. */
export function pyFloat(v: unknown): number {
  if (typeof v === 'number') return v
  if (typeof v === 'boolean') return v ? 1 : 0
  if (typeof v === 'string') {
    const t = v.trim()
    if (t !== '' && Number.isFinite(Number(t))) return Number(t)
  }
  throw new TypeError(`float() argument must be a string or a real number, not ${pyRepr(v)}`)
}

const HAS_ZONE = /(Z|[+-]\d\d:?\d\d)$/i

/** `datetime.fromisoformat(value)` as an instant (a time without a zone is UTC); null when it does not parse. */
export function parseIsoInstant(value: unknown): Date | null {
  if (typeof value !== 'string') return null
  const text = value.trim()
  if (!text) return null
  const zoned = text.includes('T') && !HAS_ZONE.test(text) ? `${text}Z` : text
  const t = Date.parse(zoned)
  return Number.isNaN(t) ? null : new Date(t)
}

/** The instant of an ISO string as ISO text; now when it does not parse (the Python `_parse_iso`). */
export const isoOrNow = (value: unknown): string => (parseIsoInstant(value) ?? new Date()).toISOString()

export function newUuid(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto
  if (c?.randomUUID) return c.randomUUID()
  const hex = (n: number): string => Array.from({ length: n }, () => Math.floor(Math.random() * 16).toString(16)).join('')
  return `${hex(8)}-${hex(4)}-4${hex(3)}-a${hex(3)}-${hex(12)}`
}
