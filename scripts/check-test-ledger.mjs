#!/usr/bin/env node
/**
 * The test ledger (scripts/test-ledger.json) lists every test file and test script that existed when the move to
 * TypeScript started, and what is to become of each. This check fails when a listed file is gone but its row is not
 * finished, so nothing is dropped by accident.
 *
 * A row: { path, group, protects, disposition: keep|port|covered-by|retire, replacement, status: open|done }.
 * A finished row for `port` or `covered-by` names its replacement; one for `retire` says why in `reason`.
 *
 *   node scripts/check-test-ledger.mjs
 */
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { dirname, join } from 'node:path'

// Not new URL('..', import.meta.url): the root vitest run uses jsdom, whose URL global node:fs rejects.
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const DISPOSITIONS = new Set(['keep', 'port', 'covered-by', 'retire'])

export function checkLedger(rows, exists) {
  const problems = []
  const seen = new Set()
  for (const r of rows) {
    if (seen.has(r.path)) problems.push(`${r.path}: listed twice`)
    seen.add(r.path)
    if (!DISPOSITIONS.has(r.disposition)) problems.push(`${r.path}: unknown disposition "${r.disposition}"`)
    if (r.status !== 'open' && r.status !== 'done') problems.push(`${r.path}: unknown status "${r.status}"`)
    if (r.status === 'done' && (r.disposition === 'port' || r.disposition === 'covered-by')) {
      if (!r.replacement) problems.push(`${r.path}: finished without naming a replacement`)
      else for (const p of [].concat(r.replacement)) if (!exists(p)) problems.push(`${r.path}: replacement ${p} does not exist`)
    }
    if (r.status === 'done' && r.disposition === 'retire' && !r.reason) problems.push(`${r.path}: retired without a reason`)
    if (!exists(r.path) && r.status !== 'done') problems.push(`${r.path}: file is gone but its row is not finished`)
    if (!exists(r.path) && r.disposition === 'keep') problems.push(`${r.path}: marked keep but gone; say what became of it`)
  }
  return problems
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const rows = JSON.parse(readFileSync(join(ROOT, 'scripts/test-ledger.json'), 'utf8'))
  const problems = checkLedger(rows, (p) => existsSync(join(ROOT, p)))
  if (problems.length) {
    console.error(`Test ledger: ${problems.length} problem(s)\n  ${problems.join('\n  ')}`)
    process.exit(1)
  }
  console.log(`Test ledger: ok (${rows.length} rows, ${rows.filter((r) => r.status === 'done').length} finished)`)
}
