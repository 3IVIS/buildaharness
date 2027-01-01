// What is taken out of text before it is stored. No model call: these are fixed formats. Screening by meaning (sensitive
// details, secrets with no recognisable shape) runs with extraction and redacts the record afterwards (stage 3).

export const REDACTED = '[redacted]'
/** The tag recalled memory is wrapped in, so that it is not stored again as something said. */
export const MEMORY_BLOCK_TAG = 'memory_notes'

const PRIVATE_SPAN = /<private>[\s\S]*?(<\/private>|$)/gi
const MEMORY_BLOCK = new RegExp(`<${MEMORY_BLOCK_TAG}>[\\s\\S]*?(</${MEMORY_BLOCK_TAG}>|$)`, 'gi')

const SECRETS: RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\b(AKIA|ASIA)[0-9A-Z]{16}\b/g,
  /\bsk-[A-Za-z0-9_-]{20,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{30,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{30,}/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
]
/** user:password inside a URL. */
const URL_CREDENTIALS = /\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@:]+:[^\s/@]+@/gi
const DIGIT_RUN = /\b\d(?:[ -]?\d){12,18}\b/g

/** The check digit every payment card number satisfies. */
function isCardNumber(run: string): boolean {
  const digits = run.replace(/\D/g, '')
  let sum = 0
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i])
    if (i % 2 === 1) d = d * 2 > 9 ? d * 2 - 9 : d * 2
    sum += d
  }
  return sum % 10 === 0
}

export type Redact = (text: string) => string

/** Text as it may be stored. Empty when nothing is left. */
export function screenText(text: string, extra?: Redact): string {
  let out = text.replace(PRIVATE_SPAN, '').replace(MEMORY_BLOCK, '')
  for (const secret of SECRETS) out = out.replace(secret, REDACTED)
  out = out.replace(URL_CREDENTIALS, `$1${REDACTED}@`).replace(DIGIT_RUN, (run) => (isCardNumber(run) ? REDACTED : run))
  return (extra ? extra(out) : out).trim()
}

/** Every string inside a value, screened. Used for the arguments of an action. */
export function screenValue(value: unknown, extra?: Redact): unknown {
  if (typeof value === 'string') return screenText(value, extra)
  if (Array.isArray(value)) return value.map((v) => screenValue(v, extra))
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, /password|secret|token|api[_-]?key|authorization/i.test(k) ? REDACTED : screenValue(v, extra)]),
    )
  }
  return value
}
