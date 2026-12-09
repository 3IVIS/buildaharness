#!/usr/bin/env node
// Frozen-golden conformance check: runs the TypeScript runner of every comparator on every fixture and compares the
// result to the committed PYTHON golden. Needs node + tsx only; it never starts Python.
//
//   node scripts/harness-conformance/check-goldens.mjs                  # all eight comparators
//   node scripts/harness-conformance/check-goldens.mjs --only=verify    # one set (ids: resolver, verify, ask-question, supervisor, runtime, memory, nodes, checkpoint)
//
// This is the whole conformance check since the live compare*.mjs comparators went with the Python harness. Rules: a fixture
// listed in the comparator's known-discrepancies-*.json is reported as tracked (exit 0); any other mismatch exits 1.
// The goldens are the last output of the Python harness (deleted 2026-12-10) and are never regenerated; see README.md, "Frozen goldens".
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { CHECKPOINT, KINDS, NODES, diff, here, listFixtures, pool } from './golden-kinds.mjs'

const only = (process.argv.find((a) => a.startsWith('--only=')) ?? '').slice('--only='.length)
const selected = (id) => !only || only === id
const readJson = (p) => JSON.parse(readFileSync(p, 'utf-8'))
const knownOf = (name) => (existsSync(join(here, name)) ? readJson(join(here, name)) : {})
const CONCURRENCY = Number(process.env.GOLDEN_CONCURRENCY ?? 6)

let fail = 0
const summary = []
function tally(kindId, pass, tracked, bad, count) {
  fail += bad
  summary.push(`${kindId}: ${pass} pass, ${tracked} tracked, ${bad} failed (${count})`)
}

function report(kindId, id, problems, known, counts) {
  if (problems.length === 0) { counts.pass++; console.log(`PASS  ${kindId}/${id}`); return }
  if (known[id]) { counts.tracked++; console.log(`TRACKED  ${kindId}/${id}: ${known[id]}`); return }
  counts.bad++
  console.log(`FAIL  ${kindId}/${id}`)
  for (const p of problems.slice(0, 12)) console.log('   ' + p)
}

for (const kind of KINDS) {
  if (!selected(kind.id)) continue
  const files = listFixtures(kind)
  const known = knownOf(kind.known)
  const counts = { pass: 0, tracked: 0, bad: 0 }
  const results = await pool(files, CONCURRENCY, async (f) => {
    const id = f.replace(/\.json$/, '')
    const goldenPath = join(here, kind.goldens, f)
    if (!existsSync(goldenPath)) return [id, [`no golden ${kind.goldens}/${f} (run gen-goldens.mjs --write)`]]
    try {
      const fixture = readJson(join(here, kind.fixtures, f))
      return [id, kind.problems(await kind.runTs(f), readJson(goldenPath), fixture)]
    } catch (err) { return [id, [`ts runner failed: ${String(err.message).split('\n').slice(0, 6).join(' | ')}`]] }
  })
  for (const [id, problems] of results) report(kind.id, id, problems, known, counts)
  const fixtureIds = new Set(files)
  for (const g of existsSync(join(here, kind.goldens)) ? readdirSync(join(here, kind.goldens)) : []) {
    if (g.endsWith('.json') && !fixtureIds.has(g)) { counts.bad++; console.log(`FAIL  ${kind.id}/${g}: orphan golden with no fixture`) }
  }
  tally(kind.id, counts.pass, counts.tracked, counts.bad, files.length)
}

if (selected(NODES.id)) {
  const known = knownOf(NODES.known)
  const counts = { pass: 0, tracked: 0, bad: 0 }
  const ts = await NODES.runTsAll()
  const goldenFiles = existsSync(join(here, NODES.goldens)) ? readdirSync(join(here, NODES.goldens)).filter((f) => f.endsWith('.json')) : []
  const ids = [...new Set([...Object.keys(ts), ...goldenFiles.map((f) => f.replace(/\.json$/, ''))])].sort()
  for (const id of ids) {
    const gp = join(here, NODES.goldens, `${id}.json`)
    const problems = !existsSync(gp) ? [`no golden for fixture ${id}`] : !(id in ts) ? [`golden ${id} has no TS output (orphan)`] : diff(ts[id], readJson(gp))
    report(NODES.id, id, problems, known, counts)
  }
  tally(NODES.id, counts.pass, counts.tracked, counts.bad, ids.length)
}

if (selected(CHECKPOINT.id)) {
  // Frozen Python-written checkpoints must resume in TypeScript to the same outcome as an uninterrupted run, and the
  // uninterrupted TS run must equal the Python one. 
  const counts = { pass: 0, tracked: 0, bad: 0 }
  const dir = join(here, CHECKPOINT.goldens)
  const golden = readJson(join(dir, 'py-baseline.json'))
  const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b)
  const check = async (name, fn) => {
    try { const got = await fn(); report(CHECKPOINT.id, name, eq(got, golden) ? [] : [`expected ${JSON.stringify(golden)}`, `got      ${JSON.stringify(got)}`], {}, counts) }
    catch (err) { report(CHECKPOINT.id, name, [`ts runner failed: ${String(err.message).split('\n').slice(0, 6).join(' | ')}`], {}, counts) }
  }
  await check('baseline: ts uninterrupted == py baseline', () => CHECKPOINT.runTsBaseline())
  for (const k of CHECKPOINT.pauseKinds) await check(`py-pause(${k}) -> ts-resume`, () => CHECKPOINT.runTsResume(join(dir, `py-pause-${k}.json`)))
  tally(CHECKPOINT.id, counts.pass, counts.tracked, counts.bad, 1 + CHECKPOINT.pauseKinds.length)
}

console.log('\n' + summary.join('\n'))
console.log(fail === 0 ? '\nall frozen-golden conformance checks passed' : `\n${fail} frozen-golden conformance check(s) FAILED`)
process.exit(fail === 0 ? 0 : 1)
