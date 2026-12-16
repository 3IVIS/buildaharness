// Small helpers for writing code as text: names, string literals, imports and indentation. No design knowledge here.

/** A TypeScript string literal in single quotes. The one way design text enters generated code. */
export function str(text: string): string {
  const inner = JSON.stringify(text).slice(1, -1).replace(/\\"/g, '"').replace(/'/g, "\\'").replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')
  return `'${inner}'`
}

/** `needs_action`, `plan-move`, `needsAction` -> ['needs', 'action']. */
export function words(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[\s_-]+/)
    .filter(Boolean)
    .map((w) => w.toLowerCase())
}

export const camel = (name: string): string => words(name).map((w, i) => (i === 0 ? w : w[0]!.toUpperCase() + w.slice(1))).join('')
export const pascal = (name: string): string => words(name).map((w) => w[0]!.toUpperCase() + w.slice(1)).join('')
export const kebab = (name: string): string => words(name).join('-')
export const upperSnake = (name: string): string => words(name).join('_').toUpperCase()
export const sentence = (name: string): string => words(name).join(' ')

/** Words that cannot be a variable or a function name in generated code. */
export const RESERVED = new Set(
  (
    'break case catch class const continue debugger default delete do else enum export extends false finally for function if ' +
    'implements import in instanceof interface let new null package private protected public return static super switch this throw ' +
    'true try typeof var void while with yield await async of undefined NaN Infinity arguments eval'
  ).split(' '),
)

/** `a.b` or `a['b']`. */
export const member = (object: string, key: string): string => (/^[A-Za-z_$][\w$]*$/.test(key) ? `${object}.${key}` : `${object}[${str(key)}]`)

/** A property name in an object literal or interface. */
export const prop = (key: string): string => (/^[A-Za-z_$][\w$]*$/.test(key) ? key : str(key))

/** Breaks a long instruction into one line per sentence, joined with `+`, so it can be read and reviewed in a diff. */
export function longString(text: string, indent: string): string {
  const parts = text.match(/[^.!?]*[.!?]+\s*|[^.!?]+$/g) ?? [text]
  if (parts.length <= 1 || parts.join('') !== text) return str(text)
  return parts.map((p) => str(p)).join(` +\n${indent}`)
}

/** A comment line's worth of design text: no line breaks and no way out of the comment. */
export const oneLine = (text: string): string => text.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').replace(/\*\//g, '* /').trim()

/** A name made of the letters and digits of `text`, safe as a variable in generated code. */
export function identOf(text: string): string {
  const joined = words(text).map((w) => w.replace(/[^a-z0-9]/g, '')).filter(Boolean).map((w, i) => (i === 0 ? w : w[0]!.toUpperCase() + w.slice(1))).join('')
  if (joined === '') return 'step'
  return /^[0-9]/.test(joined) ? `_${joined}` : joined
}

export interface ImportCandidate {
  module: string
  name: string
  type?: boolean
}

/** The imports of a file: each candidate that its code (comments left out) really uses, and no other. */
export function importsUsed(code: string, candidates: readonly ImportCandidate[]): Imports {
  const body = code
    .split('\n')
    .filter((l) => !/^\s*(\/\/|\/\*\*|\*)/.test(l))
    .join('\n')
    .replace(/'(?:[^'\\\n]|\\.)*'/g, "''")
  const imports = new Imports()
  for (const c of candidates) {
    if (!new RegExp(`(?<![\\w$])(?<![^.]\\.)${c.name.replace(/[$]/g, '\\$')}(?![\\w$])`).test(body)) continue
    if (c.type) imports.type(c.module, c.name)
    else imports.add(c.module, c.name)
  }
  return imports
}

/** Imports collected while a file is written, printed in a fixed order. */
export class Imports {
  private readonly modules = new Map<string, { values: Set<string>; types: Set<string> }>()

  add(module: string, ...names: string[]): this {
    const m = this.entry(module)
    for (const n of names) m.values.add(n)
    return this
  }

  type(module: string, ...names: string[]): this {
    const m = this.entry(module)
    for (const n of names) m.types.add(n)
    return this
  }

  private entry(module: string) {
    let m = this.modules.get(module)
    if (!m) this.modules.set(module, (m = { values: new Set(), types: new Set() }))
    return m
  }

  /** Packages first (alphabetical), then relative paths (alphabetical). */
  render(): string {
    const order = [...this.modules.keys()].sort((a, b) => Number(a.startsWith('.')) - Number(b.startsWith('.')) || (a < b ? -1 : a > b ? 1 : 0))
    const lines: string[] = []
    for (const module of order) {
      const m = this.modules.get(module)!
      const types = [...m.types].filter((t) => !m.values.has(t)).sort()
      const onlyTypes = m.values.size === 0
      const names = onlyTypes ? types : [...[...m.values].sort(), ...types.map((t) => `type ${t}`)]
      if (names.length === 0) continue
      const keyword = onlyTypes ? 'import type' : 'import'
      const one = `${keyword} { ${names.join(', ')} } from ${str(module)}`
      lines.push(one.length <= 130 ? one : `${keyword} {\n${names.map((n) => `  ${n},`).join('\n')}\n} from ${str(module)}`)
    }
    return lines.join('\n')
  }
}

/** Collects lines with indentation. */
export class Lines {
  private readonly lines: string[] = []
  private level = 0

  push(...text: string[]): this {
    for (const t of text) {
      for (const line of t.split('\n')) this.lines.push(line === '' ? '' : '  '.repeat(this.level) + line)
    }
    return this
  }

  blank(): this {
    this.lines.push('')
    return this
  }

  indent(): this {
    this.level++
    return this
  }

  dedent(): this {
    this.level--
    return this
  }

  /** `open`, the lines `body` adds one level deeper, `close`. */
  block(open: string, body: () => void, close = '}'): this {
    this.push(open)
    this.level++
    body()
    this.level--
    if (close !== '') this.push(close)
    return this
  }

  toString(): string {
    return this.lines.join('\n')
  }
}

/** The folder of a slash-separated path, as `path.posix.dirname` for the plain relative paths a design holds. */
export function posixDirname(path: string): string {
  const i = path.lastIndexOf('/')
  return i < 0 ? '.' : i === 0 ? '/' : path.slice(0, i)
}

const segments = (path: string): string[] => {
  const out: string[] = []
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') {
      if (out.length && out[out.length - 1] !== '..') out.pop()
      else out.push('..')
    } else out.push(part)
  }
  return out
}

/** `path.posix.relative` for two relative paths (both taken from the same folder), without a Node built-in so the generator runs in a page. */
export function posixRelative(from: string, to: string): string {
  const a = segments(from)
  const b = segments(to)
  let common = 0
  while (common < a.length && common < b.length && a[common] === b[common]) common++
  return [...a.slice(common).map(() => '..'), ...b.slice(common)].join('/')
}
