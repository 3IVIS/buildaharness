#!/usr/bin/env node
// Coverage table for the Aielia apps (Chat, Write, Email, Plan, Routines): one row per code module, with its real line count and a status.
//   shared part  - generated from a shared source of truth
//   shim         - imports a value from a shared library or a door to one and delegates (shim lines vs remaining app code are counted)
//   to build     - will become a shared part or be generated from a design (part name and queue item from the map)
//   app-only     - stays app code, with a reason letter (a platform/screen, b stored data, c bound to one app, d safety)
// The status of each module comes from plans/step_g_coverage.json (a hand-kept map: path -> {status, part?, queue?, reason?, why?, generatable?: {lines, section}}).
// Lines and imports are read from the files. A source file missing from the map fails the run, so new code cannot slip by.
// Usage: node scripts/gen-aielia-coverage.mjs [--check]   (writes plans/step_g_coverage.md; --check fails when it is out of date)
// The plans folder is private: when it is absent this script says so and exits 0.
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const MAP = join(ROOT, 'plans/step_g_coverage.json')
const OUT = join(ROOT, 'plans/step_g_coverage.md')
const check = process.argv.includes('--check')

if (!existsSync(join(ROOT, 'plans'))) {
  console.log('gen-aielia-coverage: no plans/ folder here (public tree); nothing to do.')
  process.exit(0)
}
if (!existsSync(MAP)) {
  console.error(`gen-aielia-coverage: ${relative(ROOT, MAP)} is missing`)
  process.exit(1)
}

const AIELIA = 'packages/aielia/src/'
const CHAT_UI = 'packages/chat-ui/src/'
const appOf = (p) => (p.startsWith(AIELIA + 'email/') || p.startsWith(CHAT_UI + 'email/') ? 'Email' : p.startsWith(AIELIA + 'writer/') || p.startsWith(CHAT_UI + 'write/') ? 'Write' : p.startsWith(AIELIA + 'planner/') || p.startsWith(CHAT_UI + 'planner/') ? 'Plan' : p.startsWith(AIELIA + 'routines/') || p.startsWith(CHAT_UI + 'routines/') ? 'Routines' : 'Chat')

function walk(dir, out = []) {
  for (const e of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`
    if (e.isDirectory()) {
      if (['node_modules', 'e2e', '__snapshots__', '__golden__'].includes(e.name)) continue
      walk(rel, out)
    } else if (/\.(ts|tsx|mjs|js|cjs)$/.test(e.name) && !/\.(test|spec)\.|\.d\.ts$/.test(e.name)) out.push(rel)
  }
  return out
}

/** A shared source: a shared library, or one of this package's own doors to one (shared-parts, mail-contract, shared-settings, shared-ui). */
const SHARED_SRC = /['"](?:@buildaharness\/(?:runtime|nodes|app-node|harness)(?:\/[^'"]*)?|(?:\.\.?\/)+(?:shared-parts|mail-contract|mail-testkit-contract|shared-settings)(?:\.js)?|(?:\.\.?\/)+shared-ui\/[^'"]*|[^'"]*\.contract(?:\.js)?)['"]\s*$/

/** A value re-export (`export ... from './x.js'`) of a file that the map already calls a shim passes the shared value on: the chain ends in a shared source (a door of a door). Plain imports of an app shim do not count. */
function reExportsShim(stmt, file) {
  if (!/^export\s/.test(stmt.trim()) || !file) return false
  const spec = /from\s+['"](\.[^'"]*)['"]\s*$/.exec(stmt)?.[1]
  if (!spec) return false
  const base = join(dirname(file), spec.replace(/\.js$/, ''))
  return ['.ts', '.tsx'].some((ext) => map[base + ext]?.status === 'shim')
}

/** Splits a file into: lines of import/export-from statements, and app code (non-blank, non-comment lines that are not such statements). Also tells whether a value (not only types) comes from a shared source. */
function analyse(text, file) {
  const noBlock = text.replace(/\/\*[\s\S]*?\*\//g, (m) => '\n'.repeat(m.split('\n').length - 1))
  const t = noBlock.split('\n').map((l) => l.replace(/\/\/.*$/, '')).join('\n')
  let covered = 0
  let sharedValue = false
  for (const m of t.matchAll(/(?:^|\n)\s*((?:import|export)\s+(?:type\s+)?(?:\*(?:\s+as\s+\w+)?|\{[^}]*\}|\w+(?:\s*,\s*(?:\{[^}]*\}|\*\s+as\s+\w+))?)\s*from\s+['"][^'"]+['"])/g)) {
    covered += m[1].split('\n').length
    if ((SHARED_SRC.test(m[1]) || reExportsShim(m[1], file)) && !/^(import|export)\s+type\s/.test(m[1].trim())) {
      const names = m[1].replace(/^(import|export)\s*/, '').replace(/\s+from[\s\S]*$/, '').replace(/^\{|\}$/g, '').split(',').map((x) => x.trim()).filter(Boolean)
      if (names.length === 0 || names.some((n) => !n.startsWith('type '))) sharedValue = true
    }
  }
  const code = Math.max(0, t.split('\n').filter((l) => l.trim()).length - covered)
  return { code, sharedValue }
}

const map = JSON.parse(readFileSync(MAP, 'utf8'))
const files = [...walk('packages/aielia/src'), ...walk('packages/chat-ui/src')].sort()
const problems = []
const rows = []
for (const f of files) {
  const entry = map[f]
  if (!entry) {
    problems.push(`not in the map: ${f}`)
    continue
  }
  const text = readFileSync(join(ROOT, f), 'utf8')
  const lines = text === '' ? 0 : text.split('\n').length - (text.endsWith('\n') ? 1 : 0)
  const { code, sharedValue } = analyse(text, f)
  let status
  let kind
  let appLines = 0 // lines of this file that stay app code, by the class below
  let buildLines = 0
  let appReason
  if (entry.status === 'shared') {
    status = 'shared part'
    kind = 'shared'
  } else if (entry.status === 'shim') {
    if (!sharedValue) {
      problems.push(`marked shim but imports no value from a shared source: ${f}`)
      continue
    }
    kind = 'shim'
    appLines = Math.min(code, lines)
    status = `shared (shim): ${lines - appLines} shim / ${appLines} app`
  } else if (entry.status === 'to-build') {
    kind = 'build'
    const sp = entry.split
    buildLines = sp ? sp.buildLines : lines
    appLines = lines - buildLines
    appReason = sp ? sp.appReason : undefined
    const built = entry.partBuilt ? 'part built, switch over' : 'part still to build'
    status = `to build (${entry.part}, queue ${entry.queue}; ${built}${sp ? `; ${buildLines} build / ${appLines} stay: ${sp.appWhy}` : ''})${entry.note ? ' - ' + entry.note : ''}`
  } else if (entry.status === 'app-only') {
    kind = 'app'
    appLines = lines
    appReason = entry.reason
    status = `app-only (${entry.reason}: ${entry.why})`
  } else {
    problems.push(`unknown status "${entry.status}": ${f}`)
    continue
  }
  rows.push({ generatable: entry.generatable, moves: entry.moves, app: appOf(f), file: f, lines, kind, status, appLines, buildLines, appReason, partBuilt: !!entry.partBuilt, part: entry.part, queue: entry.queue, sharedValue })
}
for (const k of Object.keys(map)) if (!files.includes(k)) problems.push(`in the map but no such source file: ${k}`)
if (problems.length) {
  console.error(problems.join('\n'))
  process.exit(1)
}

const apps = ['Chat', 'Write', 'Email', 'Plan', 'Routines']
const sumL = (rs, f) => rs.reduce((a, r) => a + f(r), 0)
const pct = (a, b) => (b ? `${((100 * a) / b).toFixed(1)}%` : '0%')
const out = []
out.push('# Step G coverage table', '', 'Generated by `scripts/gen-aielia-coverage.mjs` from the source files and `plans/step_g_coverage.json`. Do not edit by hand; edit the map and run the script.', '')
out.push('Lines are counted from the files (test files, type declarations and generated test folders are not modules). Classes:', '', '- **shared part**: generated from a shared source of truth (memory core).', '- **shared (shim)**: imports a value from a shared library or a door to one (shared-parts, mail-contract, shared-settings, shared-ui) and delegates to it. The `shim` lines are imports, re-exports, comments and blanks; the `app` lines are the code that remains in the file, counted by the script (non-blank, non-comment lines that are not import/export-from).', '- **to build**: the generic half is not yet in a shared part, or the part exists and the app copy is still to be switched over (`part built, switch over`) or the part itself is still to be built (`part still to build`). A row with a `split` has an estimated share that stays as screen or process wiring (counted as app-only reason a in the line totals).', '- **app-only** reasons: (a) screen or platform plumbing, (b) stored data with no safe migration yet, (c) bound to one app own data or screens, (d) a part would weaken a safety property.', '')
const rowsOf = (app) => (app === 'All' ? rows : rows.filter((r) => r.app === app))
out.push('## Totals by modules', '', '| App | Modules | shared part | shared (shim) | to build | app-only |', '|---|---|---|---|---|---|')
for (const app of [...apps, 'All']) {
  const rs = rowsOf(app)
  const n = (k) => rs.filter((r) => r.kind === k).length
  out.push(`| ${app} | ${rs.length} | ${n('shared')} | ${n('shim')} (${pct(n('shim') + n('shared'), rs.length)} with part) | ${n('build')} | ${n('app')} |`)
}
out.push('', '## Totals by lines', '', '"Lines" is the file line count. A shim file contributes its shim lines to shared (shim) and its remaining code to "shim, app code left"; a split to-build file contributes its stay-lines to app-only (a).', '', '| App | Lines | shared part | shared (shim) lines | shim files: app code left | to build | app-only |', '|---|---|---|---|---|---|---|')
for (const app of [...apps, 'All']) {
  const rs = rowsOf(app)
  const tot = sumL(rs, (r) => r.lines)
  const sh = rs.filter((r) => r.kind === 'shared')
  const sm = rs.filter((r) => r.kind === 'shim')
  const bd = sumL(rs.filter((r) => r.kind === 'build'), (r) => r.buildLines)
  const ap = sumL(rs.filter((r) => r.kind === 'app'), (r) => r.lines) + sumL(rs.filter((r) => r.kind === 'build'), (r) => r.appLines)
  const shL = sumL(sh, (r) => r.lines)
  const smL = sumL(sm, (r) => r.lines - r.appLines)
  const smA = sumL(sm, (r) => r.appLines)
  out.push(`| ${app} | ${tot} | ${shL} (${pct(shL, tot)}) | ${smL} (${pct(smL, tot)}) | ${smA} (${pct(smA, tot)}) | ${bd} (${pct(bd, tot)}) | ${ap} (${pct(ap, tot)}) |`)
}
{
  // The figures of the completion criterion (plan "Completion criterion", owner 2026-12-02), as shares of all lines.
  const all = rowsOf('All')
  const tot = sumL(all, (r) => r.lines)
  const shared = sumL(all.filter((r) => r.kind === 'shared'), (r) => r.lines) + sumL(all.filter((r) => r.kind === 'shim'), (r) => r.lines - r.appLines)
  const shimApp = sumL(all.filter((r) => r.kind === 'shim'), (r) => r.appLines)
  const build = sumL(all.filter((r) => r.kind === 'build'), (r) => r.buildLines)
  const stay = (reason) => sumL(all.filter((r) => r.kind === 'app' && r.appReason === reason), (r) => r.lines) + sumL(all.filter((r) => r.kind === 'build' && r.appReason === reason), (r) => r.appLines)
  out.push('', '## Completion criterion figures (share of all lines)', '', '| Figure | Lines | Share |', '|---|---|---|')
  out.push(`| Shared (shared part + shim lines) | ${shared} | ${pct(shared, tot)} |`, `| App code inside shim files | ${shimApp} | ${pct(shimApp, tot)} |`, `| Accepted app-only (a: ${stay('a')}, b: ${stay('b')}, c: ${stay('c')}, d: ${stay('d')}) | ${stay('a') + stay('b') + stay('c') + stay('d')} | ${pct(stay('a') + stay('b') + stay('c') + stay('d'), tot)} |`, `| Still to build | ${build} | ${pct(build, tot)} |`)
}
out.push('', '## To build: part built (switch over) or part still to build', '', '| App | Part built: modules | lines | Part still to build: modules | lines |', '|---|---|---|---|---|')
for (const app of [...apps, 'All']) {
  const rs = rowsOf(app).filter((r) => r.kind === 'build')
  const a = rs.filter((r) => r.partBuilt)
  const b = rs.filter((r) => !r.partBuilt)
  out.push(`| ${app} | ${a.length} | ${sumL(a, (r) => r.buildLines)} | ${b.length} | ${sumL(b, (r) => r.buildLines)} |`)
}
out.push('', '## App-only lines by reason (whole app-only modules plus stay-lines of split to-build files)', '', '| App | Reason | Modules | Lines |', '|---|---|---|---|')
for (const app of apps) {
  for (const reason of ['a', 'b', 'c', 'd']) {
    const whole = rows.filter((r) => r.app === app && r.kind === 'app' && r.appReason === reason)
    const part = rows.filter((r) => r.app === app && r.kind === 'build' && r.appLines > 0 && r.appReason === reason)
    if (whole.length || part.length) out.push(`| ${app} | ${reason} | ${whole.length}${part.length ? ` + ${part.length} split` : ''} | ${sumL(whole, (r) => r.lines) + sumL(part, (r) => r.appLines)} |`)
  }
}
const gen = rows.filter((r) => r.generatable)
out.push('', '## Generatable from a design section (wording, tables and records a design could emit; lines are measured, the row keeps its own status)', '', '| Module | Status | Generatable lines | Design section |', '|---|---|---|---|')
for (const r of gen.sort((a, b) => b.generatable.lines - a.generatable.lines)) out.push(`| \`${r.file.replace(/^packages\//, '')}\` | ${r.kind} | ${r.generatable.lines} | ${r.generatable.section} |`)
out.push(`| **Total** | | ${sumL(gen, (r) => r.generatable.lines)} | |`)
out.push('', '## Largest remaining to-build modules (build lines)', '', '| Module | Build lines | Part | Queue | Part built |', '|---|---|---|---|---|')
for (const r of rows.filter((x) => x.kind === 'build').sort((a, b) => b.buildLines - a.buildLines).slice(0, 30)) out.push(`| \`${r.file.replace(/^packages\//, '')}\` | ${r.buildLines} | ${r.part} | ${r.queue} | ${r.partBuilt ? 'yes' : 'no'} |`)
out.push('', '## Functions still to move, by module (build lines per function, measured; wording, types, JSX and platform calls are not listed)', '', '| Module | Build lines | Functions to move |', '|---|---|---|')
for (const r of rows.filter((x) => x.kind === 'build' && x.moves).sort((a, b) => b.buildLines - a.buildLines)) out.push(`| \`${r.file.replace(/^packages\//, '')}\` | ${r.buildLines} | ${r.moves.replace(/\|/g, '/')} |`)
for (const app of apps) {
  out.push('', `## ${app}`, '', '| Module | Lines | Status |', '|---|---|---|')
  for (const r of rows.filter((x) => x.app === app)) out.push(`| \`${r.file.replace(/^packages\//, '')}\` | ${r.lines} | ${r.status} |`)
}
const text = out.join('\n') + '\n'
if (check) {
  const have = existsSync(OUT) ? readFileSync(OUT, 'utf8') : ''
  if (have !== text) {
    console.error('plans/step_g_coverage.md is out of date: run node scripts/gen-aielia-coverage.mjs')
    process.exit(1)
  }
  console.log('step_g_coverage.md is current.')
} else {
  writeFileSync(OUT, text)
  console.log(`wrote ${relative(ROOT, OUT)}: ${rows.length} modules`)
}
