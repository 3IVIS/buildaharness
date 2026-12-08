// Request validation: the limits and shapes of `memory_api.py`'s pydantic models, written out (no schema library). Booleans are coerced as
// pydantic's lax mode does (see `laxBool`); strings are not (a number is not a string). Remaining differences are listed in the README.
import { FACT_CATEGORIES, FACT_CONFIDENCES, FACT_ORIGINS, FACT_SOURCES, WRITERS } from './contract'
import { HttpError, pyRepr, validationError } from './http-error'

export const MAX_CANDIDATES = 50
export const MAX_TEXT = 2000
export const DEFAULT_SESSION = 'default'

const len = (s: string): number => [...s].length // pydantic counts characters (code points), not UTF-16 units

export interface CandidateJudgementIn {
  containsSecret?: boolean
  redactedText?: string
  looksLikeInstruction?: boolean
}

export interface CandidateIn {
  text: string
  durable: boolean
  source: string
  confidence?: string
  category?: string
  key?: string
  project?: string
  origin?: string
  evidence?: string
  judgement?: CandidateJudgementIn
}

export interface RecordRequest {
  sessionId: string
  candidates: CandidateIn[]
  writer: string
  turn?: string
}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v)

function onlyKeys(obj: Obj, allowed: readonly string[], loc: (string | number)[]): void {
  for (const k of Object.keys(obj)) if (!allowed.includes(k)) throw validationError([...loc, k], 'Extra inputs are not permitted')
}

function str(obj: Obj, key: string, loc: (string | number)[], opts: { min?: number; max?: number; optional?: boolean; fallback?: string } = {}): string | undefined {
  const v = obj[key]
  if (v === undefined || (v === null && opts.optional)) {
    if (opts.fallback !== undefined) return opts.fallback
    if (opts.optional) return undefined
    throw validationError([...loc, key], 'Field required')
  }
  if (typeof v !== 'string') throw validationError([...loc, key], 'Input should be a valid string')
  if (opts.min !== undefined && len(v) < opts.min) throw validationError([...loc, key], `String should have at least ${opts.min} character${opts.min === 1 ? '' : 's'}`)
  if (opts.max !== undefined && len(v) > opts.max) throw validationError([...loc, key], `String should have at most ${opts.max} characters`)
  return v
}

const LAX_TRUE = new Set(['1', 'on', 't', 'true', 'y', 'yes'])
const LAX_FALSE = new Set(['0', 'off', 'f', 'false', 'n', 'no'])

/** pydantic v2 lax boolean: true/false, the numbers 1 and 0, and the strings 1 0 t f y n yes no on off true false in any case. */
function laxBool(v: unknown): boolean | undefined {
  if (typeof v === 'boolean') return v
  if (v === 1) return true
  if (v === 0) return false
  if (typeof v === 'string') {
    const t = v.toLowerCase()
    return LAX_TRUE.has(t) ? true : LAX_FALSE.has(t) ? false : undefined
  }
  return undefined
}

function bool(obj: Obj, key: string, loc: (string | number)[], opts: { optional?: boolean; fallback?: boolean } = {}): boolean | undefined {
  const v = obj[key]
  if (v === undefined || (v === null && opts.optional)) return opts.fallback
  const b = laxBool(v)
  if (b === undefined) throw validationError([...loc, key], 'Input should be a valid boolean, unable to interpret input')
  return b
}

function parseJudgement(raw: unknown, loc: (string | number)[]): CandidateJudgementIn | undefined {
  if (raw === undefined || raw === null) return undefined
  if (!isObj(raw)) throw validationError(loc, 'Input should be a valid dictionary or object')
  onlyKeys(raw, ['containsSecret', 'redactedText', 'looksLikeInstruction'], loc)
  const out: CandidateJudgementIn = {}
  const secret = bool(raw, 'containsSecret', loc, { optional: true })
  const instruction = bool(raw, 'looksLikeInstruction', loc, { optional: true })
  const redacted = str(raw, 'redactedText', loc, { max: MAX_TEXT, optional: true })
  if (secret !== undefined) out.containsSecret = secret
  if (instruction !== undefined) out.looksLikeInstruction = instruction
  if (redacted !== undefined) out.redactedText = redacted
  return out
}

function parseCandidate(raw: unknown, i: number): CandidateIn {
  const loc: (string | number)[] = ['body', 'candidates', i]
  if (!isObj(raw)) throw validationError(loc, 'Input should be a valid dictionary or object')
  onlyKeys(raw, ['text', 'durable', 'source', 'confidence', 'category', 'key', 'project', 'origin', 'evidence', 'judgement'], loc)
  const c: CandidateIn = {
    text: str(raw, 'text', loc, { min: 1, max: MAX_TEXT }) as string,
    durable: bool(raw, 'durable', loc, { fallback: false }) as boolean,
    source: str(raw, 'source', loc, { fallback: 'user_asserted' }) as string,
  }
  const optional: [keyof CandidateIn, number | undefined][] = [['confidence', undefined], ['category', undefined], ['key', 100], ['project', 200], ['origin', undefined], ['evidence', MAX_TEXT]]
  for (const [name, max] of optional) {
    const v = str(raw, name, loc, { optional: true, max })
    if (v !== undefined) (c as unknown as Obj)[name] = v
  }
  const judgement = parseJudgement(raw.judgement, [...loc, 'judgement'])
  if (judgement) c.judgement = judgement
  return c
}

/** The body of POST /memory/facts, checked in the order the Python router checks it (shape and limits, then the writer, then each candidate's enums). */
export function parseRecordBody(raw: unknown): RecordRequest {
  const loc: (string | number)[] = ['body']
  if (!isObj(raw)) throw validationError(loc, 'Input should be a valid dictionary or object')
  onlyKeys(raw, ['session_id', 'candidates', 'writer', 'turn'], loc)
  const sessionId = str(raw, 'session_id', loc, { min: 1, max: 200, fallback: DEFAULT_SESSION }) as string
  const list = raw.candidates
  if (list === undefined) throw validationError(['body', 'candidates'], 'Field required')
  if (!Array.isArray(list)) throw validationError(['body', 'candidates'], 'Input should be a valid list')
  if (list.length < 1) throw validationError(['body', 'candidates'], 'List should have at least 1 item after validation, not 0')
  if (list.length > MAX_CANDIDATES) throw validationError(['body', 'candidates'], `List should have at most ${MAX_CANDIDATES} items after validation, not ${list.length}`)
  const candidates = list.map(parseCandidate)
  const writer = str(raw, 'writer', loc, { fallback: 'in_turn' }) as string
  const turn = str(raw, 'turn', loc, { max: 200, optional: true })
  if (!WRITERS.includes(writer)) throw new HttpError(422, `invalid writer: ${pyRepr(writer)}`)
  for (const c of candidates) {
    for (const [value, allowed, name] of [
      [c.source, FACT_SOURCES, 'source'],
      [c.confidence, FACT_CONFIDENCES, 'confidence'],
      [c.category, FACT_CATEGORIES, 'category'],
      [c.origin, FACT_ORIGINS, 'origin'],
    ] as const) {
      if (value !== undefined && !allowed.includes(value)) throw new HttpError(422, `invalid ${name}: ${pyRepr(value)}`)
    }
  }
  return { sessionId, candidates, writer, ...(turn !== undefined ? { turn } : {}) }
}

/** An integer path parameter (`/facts/{index}`): digits with an optional sign, as FastAPI's int parsing accepts. */
export function parseIntParam(raw: string, name: string): number {
  if (!/^[+-]?\d+$/.test(raw)) throw validationError(['path', name], 'Input should be a valid integer, unable to parse string as an integer')
  return Number(raw)
}

export function parseSessionQuery(raw: string | undefined): string {
  if (raw === undefined) return DEFAULT_SESSION
  if (len(raw) < 1 || len(raw) > 200) throw validationError(['query', 'session_id'], 'String should have between 1 and 200 characters')
  return raw
}

export function parseProjectQuery(raw: string | undefined): string | undefined {
  if (raw !== undefined && len(raw) > 200) throw validationError(['query', 'project'], 'String should have at most 200 characters')
  return raw
}

export function parseLimitQuery(raw: string | undefined, fallback: number): number {
  if (raw === undefined) return fallback
  if (!/^[+-]?\d+$/.test(raw)) throw validationError(['query', 'limit'], 'Input should be a valid integer, unable to parse string as an integer')
  const n = Number(raw)
  if (n < 1 || n > 500) throw validationError(['query', 'limit'], 'Input should be between 1 and 500')
  return n
}
