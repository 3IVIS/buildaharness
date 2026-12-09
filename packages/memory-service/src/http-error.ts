/** An error that becomes an HTTP answer `{ detail }` (the shape FastAPI uses, so clients of the Python router see no change). */
export class HttpError extends Error {
  constructor(readonly status: number, readonly detail: unknown) {
    super(typeof detail === 'string' ? detail : JSON.stringify(detail))
    this.name = 'HttpError'
  }
}

/** The way Python's `repr()` writes a string: what the 422 detail of a bad enum value contains (`invalid source: 'nonsense'`). */
export function pyRepr(value: string): string {
  const quote = value.includes("'") && !value.includes('"') ? '"' : "'"
  const body = value
    .replace(/\\/g, '\\\\')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/\t/g, '\\t')
    .split(quote).join(`\\${quote}`)
  return `${quote}${body}${quote}`
}

/** A 422 in the FastAPI body-validation shape: `detail` is a list of `{ loc, msg, type }`. */
export function validationError(loc: (string | number)[], msg: string): HttpError {
  return new HttpError(422, [{ loc, msg, type: 'value_error' }])
}
