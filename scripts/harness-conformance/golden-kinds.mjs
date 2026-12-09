// Shared description of the eight conformance comparators for the frozen-golden path
// (gen-goldens.mjs writes/checks goldens from PYTHON; check-goldens.mjs compares the TypeScript runners to the
// committed goldens WITHOUT Python). See README.md, "Frozen goldens".
//
// A "kind" has: fixtures dir, goldens dir, how to run each side for ONE fixture, and how to compare.
// Comparison semantics are copied from the matching compare-*.mjs so the frozen check means the same thing.
import { execFile } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const here = dirname(fileURLToPath(import.meta.url))
export const PY = process.env.PYTHON ?? 'python3.12'

export function run(cmd, args, env) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { cwd: here, encoding: 'utf-8', maxBuffer: 1 << 28, env: env ?? process.env }, (err, stdout, stderr) => {
      if (err) reject(new Error(`${cmd} ${args.join(' ')} failed: ${String(stderr || err.message).split('\n').slice(-8).join('\n')}`))
      else resolve(stdout)
    })
  })
}
const tsx = (script, ...args) => run('npx', ['tsx', join(here, script), ...args])
const py = (script, ...args) => run(PY, [join(here, script), ...args])

export function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical)
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map((k) => [k, canonical(value[k])]))
  return value
}
const jsonEq = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const readJson = (p) => JSON.parse(readFileSync(p, 'utf-8'))
const known = (name) => (existsSync(join(here, name)) ? readJson(join(here, name)) : {})

export function diff(a, b, path = '') {
  if (jsonEq(a, b)) return []
  if (a && b && typeof a === 'object' && typeof b === 'object' && Array.isArray(a) === Array.isArray(b)) {
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap((k) => diff(a[k], b[k], `${path}/${k}`))
  }
  return [`${path}: ts=${JSON.stringify(a)} golden=${JSON.stringify(b)}`]
}

// Memory fixtures carry a hand-reviewed oracle (same helpers as compare-memory.mjs).
function subset(exp, act, path, errors) {
  if (exp && typeof exp === 'object' && !Array.isArray(exp)) {
    if (exp.$absent === true) { if (act !== undefined) errors.push(`${path}: expected absent, got ${JSON.stringify(act)}`); return }
    if ('$length' in exp || '$first' in exp || '$last' in exp) {
      if (!Array.isArray(act)) { errors.push(`${path}: expected an array`); return }
      if ('$length' in exp && act.length !== exp.$length) errors.push(`${path}: length ${act.length} != ${exp.$length}`)
      if ('$first' in exp) subset(exp.$first, act[0], `${path}[0]`, errors)
      if ('$last' in exp) subset(exp.$last, act[act.length - 1], `${path}[-1]`, errors)
      return
    }
    if (act === null || typeof act !== 'object' || Array.isArray(act)) { errors.push(`${path}: expected object, got ${JSON.stringify(act)}`); return }
    for (const k of Object.keys(exp)) subset(exp[k], act[k], `${path}.${k}`, errors)
    return
  }
  if (Array.isArray(exp)) {
    if (!Array.isArray(act)) { errors.push(`${path}: expected array, got ${JSON.stringify(act)}`); return }
    if (act.length !== exp.length) { errors.push(`${path}: array length ${act.length} != ${exp.length}`); return }
    exp.forEach((e, i) => subset(e, act[i], `${path}[${i}]`, errors))
    return
  }
  if (JSON.stringify(exp) !== JSON.stringify(act)) errors.push(`${path}: expected ${JSON.stringify(exp)}, got ${JSON.stringify(act)}`)
}
function oracleErrors(fixture, out, label) {
  const errors = []
  if (fixture.expected) subset(fixture.expected, { steps: out.steps, final: out.final }, label, errors)
  const blob = JSON.stringify({ steps: out.steps, final: out.final })
  for (const s of fixture.mustNotContain ?? []) if (blob.includes(s)) errors.push(`${label}: output contains forbidden string ${JSON.stringify(s)}`)
  return errors
}

const runtimeNorm = (o) => JSON.parse(JSON.stringify(o).replace(/(rebuilt-task-\d+)-[0-9a-z]+/g, '$1'))
const runtimeEnv = (f) => ({ ...process.env, ...(readJson(f).env ?? {}) })
const rel = (dir, file) => join(dir, file)

// Per-fixture kinds. runPy/runTs take the fixture file name and return the parsed output;
// problems(tsOut, golden, fixture) returns a list of mismatch lines (empty = match).
export const KINDS = [
  {
    id: 'resolver', fixtures: 'fixtures', goldens: 'goldens', known: 'known-discrepancies.json',
    runPy: async (f) => JSON.parse(await py('run_py.py', rel('fixtures', f))),
    runTs: async (f) => JSON.parse(await tsx('run-ts.mts', rel('fixtures', f))),
    problems: (ts, g) => (jsonEq(ts, g) ? [] : [`ts: ${JSON.stringify(ts)}`, `golden: ${JSON.stringify(g)}`]),
  },
  {
    id: 'verify', fixtures: 'fixtures-verify', goldens: 'goldens-verify', known: 'known-discrepancies-verify.json',
    runPy: async (f) => JSON.parse(await py('run_py_verify.py', rel('fixtures-verify', f))),
    runTs: async (f) => JSON.parse(await tsx('run-ts-verify.mts', rel('fixtures-verify', f))),
    problems: (ts, g) => (jsonEq(ts, g) ? [] : [`ts: ${JSON.stringify(ts)}`, `golden: ${JSON.stringify(g)}`]),
  },
  {
    id: 'ask-question', fixtures: 'fixtures-ask-question', goldens: 'goldens-ask-question', known: 'known-discrepancies-ask-question.json',
    runPy: async (f) => JSON.parse(await py('run_py_ask_question.py', rel('fixtures-ask-question', f))),
    runTs: async (f) => JSON.parse(await tsx('run-ts-ask-question.mts', rel('fixtures-ask-question', f))),
    problems: (ts, g) => (jsonEq(canonical(ts), canonical(g)) ? [] : [`ts: ${JSON.stringify(ts)}`, `golden: ${JSON.stringify(g)}`]),
  },
  {
    id: 'supervisor', fixtures: 'fixtures-supervisor', goldens: 'goldens-supervisor', known: 'known-discrepancies-supervisor.json',
    runPy: async (f) => JSON.parse(await py('run_py_supervisor.py', rel('fixtures-supervisor', f))),
    runTs: async (f) => JSON.parse(await tsx('run-ts-supervisor.mts', rel('fixtures-supervisor', f))),
    problems: (ts, g) => (jsonEq(canonical(ts), canonical(g)) ? [] : [`ts: ${JSON.stringify(ts)}`, `golden: ${JSON.stringify(g)}`]),
  },
  {
    id: 'runtime', fixtures: 'fixtures-runtime', goldens: 'goldens-runtime', known: 'known-discrepancies-runtime.json',
    // FROZEN (2026-12-10, retiring local mode): the Python runtime is gone; goldens-runtime holds its last output.
    frozen: true,
    runTs: async (f) => runtimeNorm(JSON.parse(await run('npx', ['tsx', join(here, 'run-ts-runtime.mts'), join(here, 'fixtures-runtime', f)], runtimeEnv(join(here, 'fixtures-runtime', f))))),
    problems: (ts, g) => diff(ts, g).slice(0, 8),
  },
  {
    id: 'memory', fixtures: 'fixtures-memory', goldens: 'goldens-memory', known: 'known-discrepancies-memory.json',
    // Golden = the Python { steps, final } only (the compared part); the fixture's own oracle is checked on the TS output too.
    // FROZEN (2026-12-09, deletion batch D-B): the Python memory twin is gone, so no `runPy` exists and gen-goldens leaves
    // goldens-memory alone. The files are the last Python output; only a hand-reviewed edit of the TS behaviour changes them.
    frozen: true,
    runTs: async (f) => { const o = JSON.parse(await tsx('run-ts-memory.mts', join(here, 'fixtures-memory', f))); return o },
    problems: (ts, g, fixture) => {
      const p = oracleErrors(fixture, ts, 'ts')
      const a = JSON.stringify(canonical({ steps: ts.steps, final: ts.final }))
      const b = JSON.stringify(canonical(g))
      if (a !== b) p.push(`ts != golden\n  ts: ${a}\n  golden: ${b}`)
      return p
    },
  },
]
for (const k of KINDS) k.knownMap = () => known(k.known)

export function listFixtures(kind) {
  return readdirSync(join(here, kind.fixtures)).filter((f) => f.endsWith('.json')).sort()
}
export const goldenText = (value) => JSON.stringify(value, null, 2) + '\n'

// Node-level: ONE process per side prints { id: projection } for every fixture.
export const NODES = {
  id: 'nodes', fixtures: 'fixtures-nodes', goldens: 'goldens-nodes', known: 'known-discrepancies-nodes.json',
  // the fixtures of the five nodes whose Python module is gone (risk, voi, parallel merge, learn_from_journal) have no live
  // Python side: run_py_nodes.py skips them and their goldens are the reference
  runPyAll: async () => JSON.parse(await py('run_py_nodes.py')),
  runTsAll: async () => JSON.parse(await tsx('run-ts-nodes.mts')),
}

// Checkpoint cross-resume: frozen PYTHON-written checkpoints + the Python baseline projection (FROZEN 2026-12-10:
// the Python runtime is deleted, so they are never regenerated).
export const CHECKPOINT = {
  id: 'checkpoint', goldens: 'goldens-checkpoint',
  pauseKinds: ['proposal', 'iteration'],
  runTsBaseline: async () => JSON.parse(await tsx('run-ts-checkpoint.mts', 'baseline')),
  runTsResume: async (file) => JSON.parse(await tsx('run-ts-checkpoint.mts', 'resume', file)),
}

export async function pool(items, limit, fn) {
  const results = new Array(items.length)
  let next = 0
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const i = next++; results[i] = await fn(items[i], i) }
  }))
  return results
}
