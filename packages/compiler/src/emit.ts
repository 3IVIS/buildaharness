// How a compiler writes a value from a flow anywhere other than as a quoted literal (repr / dumps).
//
// codegen-guard.ts refuses hostile specs before a compiler sees them. These helpers are the second, independent check at
// the place of writing: they hold for any JSON value, so a gap in the guard does not by itself become code.
import { SpecError } from './check-shape.js'

// everything Python (str.splitlines, which the compilers use to indent) or JavaScript may take as the end of a line
const LINE_ENDS = /[\n\r\v\f\x1c-\x1e\x85\u2028\u2029\x00]+/g

/** Text for a comment or a docstring: one line, and unable to close the comment or docstring it is in. */
export const oneLine = (text: string): string =>
  text.replace(LINE_ENDS, ' ').split('"""').join("'''").split('*/').join('* /').replace(/\\+$/, '')

/** A line of a docstring: as oneLine, with no escape sequence Python would read. */
export const docLine = (text: string): string => oneLine(text).split('\\').join('\\\\')

/** A value written into code as it stands: a name, never anything with a quote, a brace or a line break. */
export function ident(value: unknown, pattern: RegExp, what: string): string {
  if (typeof value !== 'string' || !pattern.test(value)) throw new SpecError(`${what} has characters that are not allowed`)
  return value
}

/** Refuses anything but a number, true, false or nothing where a setting is written into code as it is. */
export function numeric<T>(value: T, what = 'a numeric setting'): T {
  if (value === null || value === undefined || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) return value
  throw new SpecError(`${what} must be a number`)
}

/** A dotted Python module path or name: what may follow `from` and `import`. */
export const DOTTED = /^[\p{ID_Start}_]\p{ID_Continue}*(\.[\p{ID_Start}_]\p{ID_Continue}*)*$/u
