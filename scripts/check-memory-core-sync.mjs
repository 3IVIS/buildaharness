#!/usr/bin/env node
/**
 * Agent memory framework M8: sync check for spec/memory-core.json.
 *
 * 1. Runs `node spec/gen-memory-core.mjs --check` (generated files are fresh).
 * 2. Runs the TS contract test (packages/aielia/src/memory-core-contract.test.ts): TS constants,
 *    tier rules, write-route table, gate rules and undo messages equal the contract.
 * The Python side (a Fact dataclass field check and a hand-typed-literal check over
 * adapter/harness/agent_memory/) went with the Python memory twin on 2026-12-09.
 * Exit 1 on any failure.
 */
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
let failed = false
const fail = (m) => { console.error('FAIL ' + m); failed = true }
const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { cwd: root, encoding: 'utf8', ...opts })

// 1. generator freshness
{
  const r = run('node', ['spec/gen-memory-core.mjs', '--check'])
  process.stdout.write(r.stdout)
  process.stderr.write(r.stderr)
  if (r.status !== 0) fail('generated memory-core files are stale')
}

// 2. TS contract test
{
  const r = run('npx', ['vitest', 'run', 'src/memory-core-contract.test.ts'], { cwd: join(root, 'packages/aielia') })
  if (r.status !== 0) {
    process.stdout.write(r.stdout)
    process.stderr.write(r.stderr)
    fail('memory-core-contract.test.ts failed')
  } else console.log('ok   TS memory-core contract test')
}

process.exit(failed ? 1 : 0)
