#!/usr/bin/env node
// Golden generator / checker for the conformance comparators (INV-13 in-suite gate, ADR-004, plus the frozen-golden
// path that lets the TypeScript runners be checked without Python: see README.md, "Frozen goldens").
//
//   node scripts/harness-conformance/gen-goldens.mjs                    # --check (default): re-run PYTHON, compare to committed goldens
//   node scripts/harness-conformance/gen-goldens.mjs --write            # (re)write every golden from the PYTHON output
//   node scripts/harness-conformance/gen-goldens.mjs --only=verify      # one set: resolver verify ask-question supervisor
//                                                                       #   runtime nodes checkpoint   (memory is frozen: its Python runner was deleted 2026-12-09)
//
// NEEDS PYTHON 3.12 with the adapter dependencies (set PYTHON=<interpreter> to override). The committed goldens are
// the canonical PYTHON output for every fixture of the eight comparators, so they serve as the expected output for
// both the pytest/vitest INV-13 gates (resolver set: goldens/) and check-goldens.mjs (all sets, no Python).
//
// IMPORTANT: goldens encode behaviour. Only regenerate them (`--write`) when the behaviour legitimately changed AND the
// matching live comparator (compare*.mjs) still reports every fixture PASS (0 untracked) -- i.e. both runtimes were
// updated in lockstep. A `--write` that is not backed by a green comparator run is exactly the one-side drift the gate
// exists to catch. Once Python is retired, goldens are only ever rewritten by hand-reviewed edits to the TS behaviour.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { CHECKPOINT, KINDS, NODES, goldenText, here, listFixtures, pool } from './golden-kinds.mjs'

const write = process.argv.includes('--write')
const only = (process.argv.find((a) => a.startsWith('--only=')) ?? '').slice('--only='.length)
const selected = (id) => !only || only === id

let bad = 0 // stale / missing / orphan (check mode)
let wrote = 0
let total = 0

// `volatile`: the checkpoint files hold wall-clock timestamps, and random 8-hex id suffixes, so check mode compares them with those masked
// (the committed file is the frozen input; --write only rewrites it when the masked content changed).
const maskTs = (t) => t.replace(/\d{4}-\d\d-\d\dT[\d:.]+\+00:00/g, '<ts>').replace(/-[0-9a-f]{8}"/g, '-<id>"')
function settle(dirName, name, text, volatile = false) {
  total++
  const dir = join(here, dirName)
  const path = join(dir, name)
  const existing = existsSync(path) ? readFileSync(path, 'utf-8') : null
  const same = existing !== null && (volatile ? maskTs(existing) === maskTs(text) : existing === text)
  const label = `${dirName}/${name.replace(/\.json$/, '')}`
  if (write) {
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
    if (!same) { writeFileSync(path, text); console.log(`WROTE  ${label}`); wrote++ } else console.log(`ok     ${label}`)
  } else if (existing === null) { console.log(`MISSING  ${label}  (run with --write)`); bad++ }
  else if (!same) { console.log(`STALE    ${label}  (golden differs from current Python output)`); bad++ }
  else console.log(`PASS     ${label}`)
}

function orphans(dirName, names) {
  const dir = join(here, dirName)
  if (!existsSync(dir)) return
  const keep = new Set(names)
  for (const g of readdirSync(dir)) if (g.endsWith('.json') && !keep.has(g)) { console.log(`ORPHAN   ${dirName}/${g.replace(/\.json$/, '')}  (golden with no fixture)`); bad++ }
}

for (const kind of KINDS) {
  if (!selected(kind.id)) continue
  const files = listFixtures(kind)
  if (kind.frozen) { orphans(kind.goldens, files); console.log(`frozen  ${kind.goldens} (no Python runner: kept as committed)`); continue }
  const outs = await pool(files, 6, (f) => kind.runPy(f))
  files.forEach((f, i) => settle(kind.goldens, f, goldenText(outs[i])))
  orphans(kind.goldens, files)
}

if (selected(NODES.id)) {
  const all = await NODES.runPyAll()
  const ids = Object.keys(all).sort()
  for (const id of ids) settle(NODES.goldens, `${id}.json`, goldenText(all[id]))
  orphans(NODES.goldens, ids.map((i) => `${i}.json`))
}

if (selected(CHECKPOINT.id)) {
  settle(CHECKPOINT.goldens, 'py-baseline.json', goldenText(await CHECKPOINT.runPyBaseline()))
  const names = ['py-baseline.json']
  for (const k of CHECKPOINT.pauseKinds) {
    // The frozen input: a checkpoint WRITTEN BY PYTHON, resumed by the TS runtime in check-goldens.mjs.
    settle(CHECKPOINT.goldens, `py-pause-${k}.json`, goldenText(await CHECKPOINT.runPyPause(k)), true)
    names.push(`py-pause-${k}.json`)
  }
  orphans(CHECKPOINT.goldens, names)
}

if (write) console.log(`\n${wrote} golden(s) written, ${total} goldens total`)
else {
  console.log(`\n${total - bad}/${total} goldens current`)
  if (bad > 0) {
    console.error('\nFAIL: goldens are stale or missing. If the behaviour legitimately changed and the live comparators are green, run: node scripts/harness-conformance/gen-goldens.mjs --write')
    process.exit(1)
  }
}
