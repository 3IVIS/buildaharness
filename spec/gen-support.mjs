// Writes both support tables from spec/support.json: NODE_SUPPORT_MATRIX for the canvas and the runtime
// capabilities the adapter checks at /compile.
//
//   node spec/gen-support.mjs          write
//   node spec/gen-support.mjs --check  fail if a generated file is out of date
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const TABLE = 'spec/support-matrix.ts'
const PYTHON = 'adapter/_support_generated.py'
const COMPILER = 'packages/compiler/src/support-generated.ts'

export function nodeLevel(claim, result) {
  if (result === 'pass') return claim
  if (result === 'weak') return 'partial'
  if (result === 'fail') return 'missing'
  throw new Error(`unknown result "${result}"`)
}

export function matrixModule(support) {
  const row = (type, level) => `  ${`${type}:`.padEnd(25)}{ ${support.runtimes.map((r) => `${r}: '${level(r)}'`).join(', ')} },`
  const rows = [
    ...Object.entries(support.nodes).map(([type, { claim, result }]) => row(type, (r) => nodeLevel(claim[r], result[r]))),
    // node types no export implements: there is nothing to run, so nothing is claimed
    ...Object.keys(support.not_exported ?? {}).map((type) => row(type, () => 'missing')),
  ]
  return [
    '// Generated from spec/support.json by spec/gen-support.mjs: do not edit by hand.',
    "import type { AdapterName, AnyNodeType, SupportLevel } from './editor-types.js'",
    '',
    'export const NODE_SUPPORT_MATRIX: Record<AnyNodeType, Record<AdapterName, SupportLevel>> = {',
    ...rows,
    '}',
    '',
  ].join('\n')
}

export function pythonModule(support) {
  const rows = Object.entries(support.capabilities).map(([runtime, caps]) => {
    const cells = Object.entries(caps).map(([name, level]) => `        "${name}": "${level}",`)
    return [`    "${runtime}": {`, ...cells, '    },'].join('\n')
  })
  return [
    '# Generated from spec/support.json by spec/gen-support.mjs: do not edit by hand.',
    'from __future__ import annotations',
    '',
    'from typing import Literal',
    '',
    'SupportLevel = Literal["full", "partial", "missing"]',
    '',
    'RUNTIME_CAPABILITIES: dict[str, dict[str, SupportLevel]] = {',
    ...rows,
    '}',
    '',
  ].join('\n')
}

export function compilerModule(support) {
  const rows = Object.entries(support.capabilities).map(([runtime, caps]) => {
    const cells = Object.entries(caps).map(([name, level]) => `    ${name}: '${level}',`)
    return [`  ${runtime}: {`, ...cells, '  },'].join('\n')
  })
  return [
    '// Generated from spec/support.json by spec/gen-support.mjs: do not edit by hand.',
    "export type CapabilityLevel = 'full' | 'partial' | 'missing'",
    '',
    'export const RUNTIME_CAPABILITIES: Record<string, Record<string, CapabilityLevel>> = {',
    ...rows,
    '}',
    '',
  ].join('\n')
}

export function outputs(root = ROOT) {
  const support = JSON.parse(readFileSync(join(root, 'spec/support.json'), 'utf8'))
  return [
    [TABLE, matrixModule(support)],
    [PYTHON, pythonModule(support)],
    [COMPILER, compilerModule(support)],
  ]
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes('--check')
  const stale = []
  for (const [path, text] of outputs()) {
    let current = ''
    try { current = readFileSync(join(ROOT, path), 'utf8') } catch { /* not written yet */ }
    if (current === text) continue
    if (check) stale.push(path)
    else writeFileSync(join(ROOT, path), text)
  }
  if (stale.length) {
    console.error(`Support tables are out of date (run node spec/gen-support.mjs):\n  ${stale.join('\n  ')}`)
    process.exit(1)
  }
  console.log(check ? 'Support tables: up to date' : 'Support tables written')
}
