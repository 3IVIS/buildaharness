#!/usr/bin/env node
/**
 * Phase 4 (accuracy & reliability plan): stop hand-typing test/node-type/
 * service counts that drift out of sync across README.md, README_CN.md,
 * docs/getting-started.md and docs/architecture.md.
 *
 * This script computes those counts from the actual sources of truth
 * (vitest's own JSON reporter, `pytest --collect-only`, the Node/HarnessNode
 * node lists in spec/define.ts, and docker-compose.yml's services
 * block), writes a canonical summary to docs/stats.md, and rewrites the same
 * numbers in place wherever they're quoted in the doc files below.
 *
 * Deliberately NOT using `<!-- marker -->`-style comments: several of these
 * numbers live inside fenced ```bash code blocks (quickstart commands), and
 * an HTML comment inside a code fence renders as literal visible text, not
 * a hidden marker — it would show up in the copy-pasteable command itself.
 * Instead each target is a small anchored regex keyed to stable surrounding
 * text (the same approach spec/scripts/gen-json-schema.mjs uses for whole
 * files, just scoped to a substring here).
 *
 * Usage:
 *   node scripts/gen-stats.mjs           # recompute and rewrite all targets
 *   node scripts/gen-stats.mjs --check   # recompute, diff against what's on
 *                                         # disk, exit 1 on any mismatch
 *                                         # (doesn't write) — this is the CI gate
 *
 * The pytest-derived numbers require adapter/requirements-dev.txt to be
 * installed (pytest-asyncio in particular). If pytest can't be collected —
 * e.g. running this locally without the adapter's Python deps — those
 * specific replacements are skipped, with a loud warning, rather than
 * guessing or clobbering a correct on-disk value with nothing.
 */
import { createHash } from 'crypto'
import { readFileSync, writeFileSync, unlinkSync, existsSync, mkdtempSync, mkdirSync, cpSync, rmSync, symlinkSync, readdirSync } from 'fs'
import { spawnSync } from 'child_process'
import { tmpdir } from 'os'
import { join, dirname, resolve } from 'path'
import { createRequire } from 'module'
import { fileURLToPath } from 'url'

const ROOT = new URL('..', import.meta.url).pathname
const CHECK = process.argv.includes('--check')

function readRel(path) {
  return readFileSync(new URL(path, `file://${ROOT}`), 'utf8')
}

function writeRel(path, content) {
  writeFileSync(new URL(path, `file://${ROOT}`), content)
}

// ---------------------------------------------------------------------------
// Node type counts — from spec/define.ts's Node/HarnessNode unions directly,
// not a blanket regex over every `type: z.literal(...)` in the file (that
// also matches edge types and unrelated JSON-schema-shaped literals — see
// StateSchema's `type: z.literal('object')`, which isn't a node at all).
// ---------------------------------------------------------------------------

function extractArrayMembers(src, startMarker) {
  const start = src.indexOf(startMarker)
  const arrEnd = start === -1 ? -1 : src.indexOf(']', start + startMarker.length)
  if (arrEnd === -1) throw new Error(`gen-stats: could not find "${startMarker}...]" in spec/define.ts`)
  return src
    .slice(start + startMarker.length, arrEnd)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
}

function computeNodeTypeCounts() {
  const src = readRel('spec/define.ts')
  const execution = extractArrayMembers(src, 'const nodeMembers = [').length
  const harness = extractArrayMembers(src, "const HarnessNode = z.discriminatedUnion('type', [").length
  return { execution, harness, total: execution + harness }
}

// ---------------------------------------------------------------------------
// Docker Compose service count — top-level keys under `services:`, excluding
// one-shot init jobs (`restart: "no"`) since those aren't long-running
// services in the "N services" sense the docs use (matches the existing,
// already-correct "12 services" figure: 13 top-level keys minus minio-init).
// ---------------------------------------------------------------------------

function computeDockerServiceCount() {
  const lines = readRel('docker-compose.yml').split('\n')
  const servicesIdx = lines.findIndex((l) => l.trim() === 'services:')
  if (servicesIdx === -1) throw new Error('gen-stats: no top-level "services:" key in docker-compose.yml')

  let end = lines.length
  for (let i = servicesIdx + 1; i < lines.length; i++) {
    if (/^[a-zA-Z]/.test(lines[i])) { end = i; break }
  }
  const block = lines.slice(servicesIdx + 1, end)

  const serviceStarts = []
  block.forEach((l, i) => { if (/^ {2}[a-zA-Z0-9_.-]+:\s*$/.test(l)) serviceStarts.push(i) })

  let persistent = 0
  for (let i = 0; i < serviceStarts.length; i++) {
    const from = serviceStarts[i]
    const to = i + 1 < serviceStarts.length ? serviceStarts[i + 1] : block.length
    const body = block.slice(from, to).join('\n')
    if (!/restart:\s*["']?no["']?/.test(body)) persistent++
  }
  return persistent
}

// ---------------------------------------------------------------------------
// Public-only snapshot — this repo uses a dual public/private git overlay
// (two GIT_DIRs sharing one working tree). Counting tests directly against
// the live working tree silently includes private-only content: private-only test files
// inflate the pytest count, and private-only source picked up by
// src/spec/flows/index.ts's import.meta.glob adds extra
// EXAMPLE_FLOWS entries and therefore extra parameterized vitest cases. That
// produced wrong numbers twice before this existed (commits c5b0277,
// 33bab9c) — CI's own checkout is always public-only, so a local run against
// the merged tree drifts from what CI computes.
//
// Fix: reuse git's own idea of "what's in the public repo" — `git ls-files`
// (tracked) plus `git ls-files --others --exclude-standard` (untracked but
// not excluded by core.excludesFile, the same mechanism that keeps
// private-only paths out of commits) is exactly the file set a
// clean `git clone` of the public repo would contain. Copy just that set into
// a scratch directory and compute every count against the copy instead of
// the live tree. node_modules is symlinked in rather than reinstalled —
// dependencies don't differ between the two overlays, only source does.
// ---------------------------------------------------------------------------

// Optional extensions: every scripts/gen-stats.d/*.cjs may export
// `extraReplacements(stats, { single })` returning more in-place replacement
// targets, for docs that exist only in a checkout with an overlay layered on
// top. A plain public clone has none, so nothing here is loaded and the
// public-only file set is simply the whole tree. Loaded synchronously (CommonJS)
// because main() below is synchronous.
function loadExtensions() {
  const dir = new URL('gen-stats.d/', import.meta.url)
  if (!existsSync(dir)) return []
  const require = createRequire(import.meta.url)
  return readdirSync(dir)
    .filter((f) => f.endsWith('.cjs'))
    .sort()
    .map((f) => require(fileURLToPath(new URL(f, dir))))
}

const EXTENSIONS = loadExtensions()

function hasPrivateOverlay() {
  // An overlay is layered on this working tree exactly when it ships an extension.
  return EXTENSIONS.length > 0
}

function listPublicFiles() {
  // The file list is several MB (spawnSync's default 1 MB buffer ends the child with ENOBUFS and a null status).
  const tracked = spawnSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
  if (tracked.status !== 0) {
    throw new Error(`gen-stats: git ls-files failed:\n${tracked.stderr || tracked.error}`)
  }
  const untracked = spawnSync('git', ['ls-files', '-z', '--others', '--exclude-standard'], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  })
  if (untracked.status !== 0) {
    throw new Error(`gen-stats: git ls-files --others failed:\n${untracked.stderr}`)
  }
  const files = new Set()
  for (const out of [tracked.stdout, untracked.stdout]) {
    for (const f of out.split('\0')) if (f) files.add(f)
  }
  return [...files]
}

function buildPublicOnlySnapshot() {
  const dir = mkdtempSync(join(tmpdir(), 'gen-stats-public-'))
  for (const rel of listPublicFiles()) {
    const dest = join(dir, rel)
    mkdirSync(dirname(dest), { recursive: true })
    cpSync(join(ROOT, rel), dest)
  }
  // Symlink node_modules trees (root + each npm workspace package) so
  // npm/vitest resolve deps without reinstalling.
  const nodeModuleDirs = ['node_modules']
  for (const entry of readdirSync(join(ROOT, 'packages'), { withFileTypes: true })) {
    if (entry.isDirectory()) nodeModuleDirs.push(`packages/${entry.name}/node_modules`)
  }
  for (const rel of nodeModuleDirs) {
    const src = join(ROOT, rel)
    if (!existsSync(src)) continue
    const dest = join(dir, rel)
    mkdirSync(dirname(dest), { recursive: true })
    symlinkSync(src, dest)
  }
  return dir
}

// ---------------------------------------------------------------------------
// Vitest counts — root `vitest run` already aggregates every workspace
// package (verified: one run covers src/ and all packages/*), so this is a
// single command, not one per package.
// ---------------------------------------------------------------------------

function computeVitestStats(cwd) {
  const outFile = join(cwd, '.gen-stats-vitest.json')
  const result = spawnSync('npx', ['vitest', 'run', '--reporter=json', `--outputFile=${outFile}`], {
    cwd,
    encoding: 'utf8',
  })
  if (result.status !== 0) {
    // Name the failing tests: the report is written even when tests fail, and the raw output alone buries them.
    let failed = ''
    try {
      const report = JSON.parse(readFileSync(outFile, 'utf8'))
      const names = []
      for (const f of report.testResults) {
        for (const t of f.assertionResults) if (t.status === 'failed') names.push(`${f.name.replace(cwd, '')} > ${t.fullName}: ${(t.failureMessages?.[0] ?? '').split('\n')[0]}`)
        if (f.status === 'failed' && !f.assertionResults.some((t) => t.status === 'failed')) names.push(`${f.name.replace(cwd, '')} (the file failed to run): ${(f.message ?? '').split('\n')[0]}`)
      }
      failed = names.length ? `\nFailing tests:\n${names.join('\n')}\n` : ''
    } catch {
      /* no report */
    }
    throw new Error(`gen-stats: vitest run failed:${failed}\n${result.stdout}\n${result.stderr}`)
  }
  const data = JSON.parse(readFileSync(outFile, 'utf8'))
  unlinkSync(outFile)
  return { tests: data.numTotalTests, files: data.testResults.length }
}

// ---------------------------------------------------------------------------
// Pytest counts — collect-only (fast, no DB/services needed; conftest.py
// sets its own env-var defaults at import time). Requires
// adapter/requirements-dev.txt (pytest-asyncio) to be installed; if it
// isn't, we can't get a real number and must not guess one.
// ---------------------------------------------------------------------------

function collectPytestCount(cwd, args) {
  const result = spawnSync('python3', ['-m', 'pytest', ...args, '--collect-only', '-q'], {
    cwd,
    encoding: 'utf8',
  })
  const out = result.stdout || ''
  const m = out.match(/(\d+) tests? collected/)
  if (!m) {
    throw new Error(`pytest collection did not report a count (is adapter/requirements-dev.txt installed?):\n${out}\n${result.stderr || ''}`)
  }
  return parseInt(m[1], 10)
}

function computePytestStats(cwd) {
  return {
    full: collectPytestCount(cwd, ['adapter/tests/']),
    maf: collectPytestCount(cwd, ['adapter/tests/test_maf_adapter.py']),
  }
}

function formatThousands(n) {
  return n.toLocaleString('en-US')
}

// ---------------------------------------------------------------------------
// Anchored replacements — one entry per number (or small cluster of numbers)
// quoted in the docs, keyed to stable surrounding text. `apply(content)`
// returns the rewritten content, or `null` if the anchor text wasn't found
// (doc prose changed — surfaced as a warning, not a silent no-op).
// `pytest: true` means this replacement is skipped when pytest stats aren't
// available (adapter/requirements-dev.txt not installed).
// ---------------------------------------------------------------------------

function single(pattern, replacer) {
  return (content) => {
    if (!pattern.test(content)) return null
    return content.replace(pattern, replacer)
  }
}

function buildReplacements(stats) {
  const { nodeTypes, dockerServices, vitest, pytest, pytestLocal } = stats
  const totalTests = pytest ? vitest.tests + pytest.full : null

  return [
    // --- README.md ---------------------------------------------------------
    {
      file: 'README.md',
      pytest: true,
      apply: single(
        /(!\[Tests\]\(https:\/\/img\.shields\.io\/badge\/tests-)([^-]+)(-brightgreen\.svg\))/,
        (_m, pre, _num, post) => `${pre}${formatThousands(totalTests).replace(/,/g, '%2C')}%20passing${post}`,
      ),
    },
    {
      file: 'README.md',
      apply: single(
        /(\| \*prompt in → answer out\* \| \*)(\d+)( nodes · 11 layers\* \|)/,
        (_m, pre, _num, post) => `${pre}${nodeTypes.total}${post}`,
      ),
    },
    {
      file: 'README.md',
      apply: single(
        /(Canvas with )(\d+ node types \(\d+ execution \+ \d+ harness\))/,
        (_m, pre) => `${pre}${nodeTypes.total} node types (${nodeTypes.execution} execution + ${nodeTypes.harness} harness)`,
      ),
    },
    {
      // Moved out of README.md into docs/nodes.md when the README was
      // restructured to lead with the assistant (2026-09-02).
      file: 'docs/nodes.md',
      apply: single(
        /(built from \*\*)(\d+)( core nodes\*\* and \*\*)(\d+)( harness-layer nodes\*\*)/,
        (_m, p1, _n1, p2, _n2, p3) => `${p1}${nodeTypes.execution}${p2}${nodeTypes.harness}${p3}`,
      ),
    },
    {
      file: 'README.md',
      apply: single(
        /(docker compose up(?: {2,})?# start all )(\d+)( services)/,
        (_m, pre, _num, post) => `${pre}${dockerServices}${post}`,
      ),
    },
    {
      file: 'README.md',
      pytest: true,
      apply: single(
        /(# MAF suite \()(\d+)( tests\))/,
        (_m, pre, _num, post) => `${pre}${pytest.maf}${post}`,
      ),
    },
    {
      file: 'README.md',
      apply: single(
        /(all )(\d+)( node types, edges, fields)/,
        (_m, pre, _num, post) => `${pre}${nodeTypes.total}${post}`,
      ),
    },

    // --- README_CN.md -------------------------------------------------------
    {
      file: 'README_CN.md',
      pytest: true,
      apply: single(
        /(!\[Tests\]\(https:\/\/img\.shields\.io\/badge\/测试-)([^-]+)(-brightgreen\.svg\))/,
        (_m, pre, _num, post) => `${pre}${formatThousands(totalTests).replace(/,/g, '%2C')}%20通过${post}`,
      ),
    },
    {
      file: 'README_CN.md',
      apply: single(
        /(\| \*提示输入 → 答案输出\* \| \*)(\d+)( 个节点 · 11 层\* \|)/,
        (_m, pre, _num, post) => `${pre}${nodeTypes.total}${post}`,
      ),
    },
    {
      file: 'README_CN.md',
      apply: single(
        /(画布，含 )(\d+)( 种节点类型（)(\d+)( 个执行节点 \+ )(\d+)( 个线束节点）)/,
        (_m, p1, _n1, p2, _n2, p3, _n3, p4) => `${p1}${nodeTypes.total}${p2}${nodeTypes.execution}${p3}${nodeTypes.harness}${p4}`,
      ),
    },
    {
      file: 'README_CN.md',
      apply: single(
        /(docker compose up(?: {2,})?# 启动全部 )(\d+)( 个服务)/,
        (_m, pre, _num, post) => `${pre}${dockerServices}${post}`,
      ),
    },
    {
      file: 'README_CN.md',
      pytest: true,
      apply: single(
        /(# MAF 套件（)(\d+)( 个测试）)/,
        (_m, pre, _num, post) => `${pre}${pytest.maf}${post}`,
      ),
    },

    // --- targets contributed by an overlay's extensions (scripts/gen-stats.d/) ---
    // An extension target may set `requires: 'pytestLocal'` to read this actual
    // working tree's full (unsanitized) suite instead of the public-only count.
    ...EXTENSIONS.flatMap((ext) => ext.extraReplacements(stats, { single })),

    // --- docs/getting-started.md --------------------------------------------
    {
      file: 'docs/getting-started.md',
      pytest: true,
      apply: single(
        /(# Adapter \()(\d+)( tests\))/,
        (_m, pre, _num, post) => `${pre}${pytest.full}${post}`,
      ),
    },

    // --- docs/architecture.md -----------------------------------------------
    {
      file: 'docs/architecture.md',
      apply: single(
        /(field-by-field reference for all )(\d+)( node types)/,
        (_m, pre, _num, post) => `${pre}${nodeTypes.total}${post}`,
      ),
    },
  ]
}

function renderStatsDoc(stats) {
  const { nodeTypes, dockerServices, vitest, pytest } = stats
  const pytestRow = pytest
    ? `| Adapter tests (pytest) | ${pytest.full} | \`pytest adapter/tests/ -v\` |\n| MAF adapter tests | ${pytest.maf} | \`pytest adapter/tests/test_maf_adapter.py -v\` |\n| Project-wide tests | ${formatThousands(vitest.tests + pytest.full)} | pytest + vitest combined |`
    : `| Adapter tests (pytest) | _unavailable — adapter/requirements-dev.txt not installed when this was generated_ | \`pytest adapter/tests/ -v\` |`

  return `<!-- Generated by scripts/gen-stats.mjs — do not hand-edit. Run \`node scripts/gen-stats.mjs\` to refresh, or \`node scripts/gen-stats.mjs --check\` to verify it's current (this is what CI runs). -->

# Repo stats

Canonical source for the counts quoted elsewhere in the docs (README.md, README_CN.md,
docs/getting-started.md, docs/architecture.md) — those files are rewritten in place by this same script,
not transcluded, since GitHub-rendered markdown has no include mechanism.

| Metric | Count | Source |
|---|---|---|
| Frontend tests (vitest) | ${vitest.tests} across ${vitest.files} files | \`npm test\` (root — aggregates src/ and every packages/* workspace) |
${pytestRow}
| Node types | ${nodeTypes.total} (${nodeTypes.execution} execution + ${nodeTypes.harness} harness) | \`Node\`/\`HarnessNode\` discriminated unions in \`spec/schema.ts\` |
| Docker Compose services | ${dockerServices} | \`docker-compose.yml\` top-level \`services:\` keys, excluding one-shot \`restart: "no"\` init jobs |
`
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------


// ---------------------------------------------------------------------------
// Cache of the counts that need a full test run. The counts depend only on the files, so when no non-ignored file changed since a
// run that succeeded, the stored counts are the answer and the run is skipped. The fingerprint leaves out what cannot change a
// count (built output, caches) and the generated docs themselves, so writing the docs does not invalidate it. Stored inside .git,
// per clone, never committed. CI has no cache and always runs everything. GEN_STATS_NO_CACHE=1 turns it off.
// ---------------------------------------------------------------------------

const FINGERPRINT_SKIP = /(^|\/)(dist|__pycache__|node_modules)\/|^(docs\/stats\.md|README\.md|README_CN\.md)$|\.pyc$/

function treeFingerprint() {
  const hash = createHash('sha256')
  for (const rel of listPublicFiles().filter((f) => !FINGERPRINT_SKIP.test(f)).sort()) {
    try {
      hash.update(`${rel}\0`).update(readFileSync(join(ROOT, rel))).update('\0')
    } catch {
      hash.update(`${rel}\0missing\0`)
    }
  }
  return hash.digest('hex')
}

function cachePath() {
  const r = spawnSync('git', ['rev-parse', '--git-common-dir'], { cwd: ROOT, encoding: 'utf8' })
  return r.status === 0 ? join(resolve(ROOT, r.stdout.trim()), 'gen-stats-cache.json') : null
}

function readCache(fingerprint) {
  const file = cachePath()
  if (!file || process.env.GEN_STATS_NO_CACHE || !existsSync(file)) return null
  try {
    const c = JSON.parse(readFileSync(file, 'utf8'))
    return c.fingerprint === fingerprint ? c.counts : null
  } catch {
    return null
  }
}

function writeCache(fingerprint, counts) {
  const file = cachePath()
  if (file) writeFileSync(file, JSON.stringify({ fingerprint, counts }))
}

function main() {
  const overlay = hasPrivateOverlay()
  const nodeTypes = computeNodeTypeCounts()
  const dockerServices = computeDockerServiceCount()
  const fingerprint = treeFingerprint()
  const cached = readCache(fingerprint)
  let vitest, pytest, pytestLocal
  if (cached) {
    console.log('ℹ️   No file changed since the last counted run: using its test counts (GEN_STATS_NO_CACHE=1 runs everything again).')
    ;({ vitest, pytest, pytestLocal } = cached)
  } else {
    const statsCwd = overlay ? buildPublicOnlySnapshot() : ROOT
    if (overlay) {
      console.log(`ℹ️   Overlay detected (${EXTENSIONS.length} stats extension(s) loaded) — computing vitest/pytest counts from a public-only snapshot at ${statsCwd}.`)
    }
    vitest = computeVitestStats(statsCwd)

    pytest = null
    try {
      pytest = computePytestStats(statsCwd)
    } catch (err) {
      console.warn(`⚠️   Skipping pytest-derived stats: ${err.message}`)
    }

    // An overlay's targets may document this actual working tree's own
    // (unsanitized) full suite, not the public-repo count — only worth a
    // second pytest run when the overlay is actually present and the numbers
    // could differ; otherwise statsCwd === ROOT already and pytest === pytestLocal.
    pytestLocal = pytest
    if (overlay) {
      try {
        pytestLocal = computePytestStats(ROOT)
      } catch (err) {
        console.warn(`⚠️   Skipping the local (unsanitized) pytest count: ${err.message}`)
        pytestLocal = null
      }
    }

    if (overlay) rmSync(statsCwd, { recursive: true, force: true })
    // Only a run that got every number is worth keeping: a missing pytest count must be tried again.
    if (pytest && pytestLocal) writeCache(fingerprint, { vitest, pytest, pytestLocal })
  }

  const stats = { nodeTypes, dockerServices, vitest, pytest, pytestLocal }
  const replacements = buildReplacements(stats)
  const statsDoc = renderStatsDoc(stats)

  let ok = true

  // docs/stats.md
  {
    const existing = existsSync(new URL('docs/stats.md', `file://${ROOT}`)) ? readRel('docs/stats.md') : null
    if (CHECK) {
      if (existing !== statsDoc) {
        console.error('❌  docs/stats.md is out of date. Run `node scripts/gen-stats.mjs`.')
        ok = false
      } else {
        console.log('✅  docs/stats.md is up to date.')
      }
    } else {
      writeRel('docs/stats.md', statsDoc)
      console.log('✅  Wrote docs/stats.md')
    }
  }

  // Anchored in-place replacements, grouped by file so each file is read/written once.
  const byFile = new Map()
  for (const r of replacements) {
    if (r.pytest && !pytest) continue
    if (r.requires === 'pytestLocal' && !pytestLocal) continue
    if (!byFile.has(r.file)) byFile.set(r.file, [])
    byFile.get(r.file).push(r)
  }

  for (const [file, rs] of byFile) {
    if (!existsSync(new URL(file, `file://${ROOT}`))) continue // e.g. an extension's target file absent from this checkout
    const original = readRel(file)
    let content = original
    for (const r of rs) {
      const next = r.apply(content)
      if (next === null) {
        console.warn(`⚠️   ${file}: an anchor pattern was not found — doc text may have changed; update gen-stats.mjs.`)
        continue
      }
      content = next
    }
    if (content === original) continue
    if (CHECK) {
      console.error(`❌  ${file} has stale stats. Run \`node scripts/gen-stats.mjs\`.`)
      ok = false
    } else {
      writeRel(file, content)
      console.log(`✅  Updated stats in ${file}`)
    }
  }

  if (!pytest) {
    console.warn('⚠️   pytest-derived numbers (test badge, MAF/full suite counts) were not checked/updated this run — adapter/requirements-dev.txt was not importable.')
  }

  if (CHECK && !ok) {
    process.exit(1)
  }
}

main()
