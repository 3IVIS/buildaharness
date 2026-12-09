// The runner of the language-neutral REST case file (spec/memory-rest-cases.json). The Python twin of this file is
// adapter/tests/test_memory_rest_cases.py; the two must stay equivalent (same expansions, same matchers). A runner needs a `CaseDriver`:
// something that starts a fresh service with a case's environment flags and sends one request as a named actor. It knows nothing about Hono,
// so the same runner can drive the TypeScript handler directly, a server over the network or (with a Python driver) the FastAPI app.

export interface SendRequest {
  method: string
  path: string
  query?: Record<string, string | number>
  body?: unknown
  rawBody?: string
}

export interface SendResponse {
  status: number
  /** Parsed JSON body, or undefined when the body was not JSON. */
  json: unknown
  text: string
}

export interface CaseSession {
  /** `actor` is a name from the case file (alice, bob, alice_org2, invalid_token) or null for no credentials. */
  send(actor: string | null, request: SendRequest): Promise<SendResponse>
  close?(): Promise<void>
}

export interface CaseDriver {
  start(env: Record<string, string>): Promise<CaseSession>
}

export interface StepExpect {
  status: number | number[]
  body?: unknown
}

export interface CaseStep {
  as?: string | null
  method?: string
  path?: string
  query?: Record<string, unknown>
  body?: unknown
  rawBody?: string
  expect?: StepExpect & { python?: StepExpect; typescript?: StepExpect }
  save?: Record<string, string>
  parallel?: CaseStep[]
}

export interface RestCase {
  id: string
  doc?: string
  routes: string[]
  env?: Record<string, string>
  steps: CaseStep[]
}

export interface CaseFile {
  version: number
  routes: string[]
  cases: RestCase[]
}

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/
type Saved = Record<string, unknown>

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)

export function expand(value: unknown, saved: Saved): unknown {
  if (typeof value === 'string') return value.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(saved[name]))
  if (Array.isArray(value)) {
    const out: unknown[] = []
    for (const item of value) {
      if (isObj(item) && Object.keys(item).length === 1 && '$repeat' in item) {
        const spec = item.$repeat as { n: number; item: unknown }
        for (let i = 0; i < spec.n; i++) out.push(expand(JSON.parse(JSON.stringify(spec.item).split('{i}').join(String(i))), saved))
      } else out.push(expand(item, saved))
    }
    return out
  }
  if (isObj(value)) {
    const keys = Object.keys(value)
    if (keys.length === 1 && keys[0] === '$text') {
      const spec = value.$text as { prefix?: string; fill?: string; length: number }
      return ((spec.prefix ?? '') + (spec.fill ?? 'x').repeat(spec.length)).slice(0, spec.length)
    }
    return Object.fromEntries(keys.map((k) => [k, expand(value[k], saved)]))
  }
  return value
}

const SCALAR_MATCHERS: Record<string, (v: unknown) => boolean> = {
  $any: () => true,
  $string: (v) => typeof v === 'string' && v !== '',
  $iso: (v) => typeof v === 'string' && ISO.test(v),
  $int: (v) => typeof v === 'number' && Number.isInteger(v),
  $bool: (v) => typeof v === 'boolean',
}

const show = (v: unknown): string => JSON.stringify(v)

/** Differences between a matcher tree and a JSON value; an empty list is a match. */
export function match(expected: unknown, actual: unknown, path = '$'): string[] {
  if (typeof expected === 'string' && expected in SCALAR_MATCHERS) {
    return SCALAR_MATCHERS[expected](actual) ? [] : [`${path}: expected ${expected}, got ${show(actual)}`]
  }
  if (typeof expected === 'string' && expected.startsWith('$contains:')) {
    const needle = expected.slice('$contains:'.length)
    return typeof actual === 'string' && actual.includes(needle) ? [] : [`${path}: ${show(actual)} lacks ${show(needle)}`]
  }
  if (typeof expected === 'string' && expected.startsWith('$notcontains:')) {
    const needle = expected.slice('$notcontains:'.length)
    return typeof actual === 'string' && !actual.includes(needle) ? [] : [`${path}: ${show(actual)} has ${show(needle)}`]
  }
  if (isObj(expected)) {
    const keys = Object.keys(expected)
    if (keys.length === 1 && keys[0] === '$oneOf') {
      return (expected.$oneOf as unknown[]).some((opt) => match(opt, actual, path).length === 0) ? [] : [`${path}: ${show(actual)} is none of ${show(expected.$oneOf)}`]
    }
    if (keys.length === 1 && keys[0] === '$len') {
      return Array.isArray(actual) && actual.length === expected.$len ? [] : [`${path}: expected a list of ${expected.$len}, got ${show(actual)}`]
    }
    if (keys.length === 1 && keys[0] === '$subset') {
      if (!isObj(actual)) return [`${path}: expected an object, got ${show(actual)}`]
      return Object.entries(expected.$subset as Record<string, unknown>).flatMap(([k, v]) => (k in actual ? match(v, actual[k], `${path}.${k}`) : [`${path}.${k}: missing`]))
    }
    if (!isObj(actual)) return [`${path}: expected an object, got ${show(actual)}`]
    const errs = Object.keys(actual).filter((k) => !(k in expected)).map((k) => `${path}.${k}: unexpected key`)
    for (const k of keys) errs.push(...(k in actual ? match(expected[k], actual[k], `${path}.${k}`) : [`${path}.${k}: missing`]))
    return errs
  }
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual) || actual.length !== expected.length) return [`${path}: expected a list of ${expected.length}, got ${show(actual)}`]
    return expected.flatMap((e, i) => match(e, actual[i], `${path}[${i}]`))
  }
  return expected === actual ? [] : [`${path}: expected ${show(expected)}, got ${show(actual)}`]
}

function dig(value: unknown, path: string): unknown {
  let cur = value
  for (const part of path.split('.')) cur = Array.isArray(cur) ? cur[Number(part)] : (cur as Record<string, unknown>)[part]
  return cur
}

async function sendStep(session: CaseSession, step: CaseStep, saved: Saved): Promise<string[]> {
  const request: SendRequest = { method: step.method as string, path: expand(step.path, saved) as string }
  if (step.query) request.query = expand(step.query, saved) as Record<string, string | number>
  if (step.rawBody !== undefined) request.rawBody = step.rawBody
  else if (step.body !== undefined) request.body = expand(step.body, saved)
  const res = await session.send(step.as ?? null, request)
  const full = step.expect as NonNullable<CaseStep['expect']>
  const expect = (full.typescript ?? full) as StepExpect // a divergence case has one expectation per runner
  const allowed = Array.isArray(expect.status) ? expect.status : [expect.status]
  const errors: string[] = []
  if (!allowed.includes(res.status)) errors.push(`status ${res.status} not in ${show(allowed)}: ${res.text.slice(0, 300)}`)
  if (expect.body !== undefined) {
    if (res.json === undefined) errors.push(`response is not JSON: ${res.text.slice(0, 200)}`)
    else errors.push(...match(expand(expect.body, saved), res.json))
  }
  if (errors.length === 0) for (const [name, path] of Object.entries(step.save ?? {})) saved[name] = dig(res.json, path)
  return errors.map((e) => `${step.method} ${step.path}: ${e}`)
}

/** Runs one case on a fresh service; returns the failures (empty = passed). Stops at the first failing step. */
export async function runCase(testCase: RestCase, driver: CaseDriver): Promise<string[]> {
  const session = await driver.start(testCase.env ?? {})
  const saved: Saved = {}
  const failures: string[] = []
  try {
    for (const step of testCase.steps) {
      if (step.parallel) failures.push(...(await Promise.all(step.parallel.map((s) => sendStep(session, s, saved)))).flat())
      else failures.push(...(await sendStep(session, step, saved)))
      if (failures.length > 0) break
    }
  } finally {
    await session.close?.()
  }
  return failures
}
