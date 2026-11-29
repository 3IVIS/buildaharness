// Writes both support tables from spec/support.json: NODE_SUPPORT_MATRIX in the canvas schema copies and the
// runtime capabilities the adapter checks at /compile.
//
//   node spec/gen-support.mjs          write
//   node spec/gen-support.mjs --check  fail if a generated file is out of date
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const SCHEMA_COPIES = ['src/spec/schema.ts', 'packages/canvas/src/spec/schema.ts']
const PYTHON = 'adapter/_support_generated.py'
const MATRIX = /(?:^\/\/[^\n]*\n)*^export const NODE_SUPPORT_MATRIX[\s\S]*?^\}$/m

export function nodeLevel(claim, result) {
  if (result === 'pass') return claim
  if (result === 'weak') return 'partial'
  if (result === 'fail') return 'missing'
  throw new Error(`unknown result "${result}"`)
}

/** Only the node types this schema copy declares: the copies differ until there is one schema. */
export function matrixBlock(support, source) {
  // A copy declares a type by naming it outside the table: as a z.literal or in a type union.
  const rest = source.replace(MATRIX, '')
  const declared = Object.entries(support.nodes).filter(([type]) => rest.includes(`'${type}'`))
  const rows = declared.map(([type, { claim, result }]) => {
    const cells = support.runtimes.map((r) => `${r}: '${nodeLevel(claim[r], result[r])}'`).join(', ')
    return `  ${`${type}:`.padEnd(25)}{ ${cells} },`
  })
  return [
    '// Generated from spec/support.json by spec/gen-support.mjs: do not edit by hand.',
    'export const NODE_SUPPORT_MATRIX: Record<AnyNodeType, Record<AdapterName, SupportLevel>> = {',
    ...rows,
    '}',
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

/** The generated block replaces the table and the comment lines directly above it. */
export function replaceMatrix(source, block) {
  if (!MATRIX.test(source)) throw new Error('NODE_SUPPORT_MATRIX not found')
  return source.replace(MATRIX, () => block)
}

export function outputs(root = ROOT) {
  const read = (p) => readFileSync(join(root, p), 'utf8')
  const support = JSON.parse(read('spec/support.json'))
  return [
    ...SCHEMA_COPIES.map((p) => [p, replaceMatrix(read(p), matrixBlock(support, read(p)))]),
    [PYTHON, pythonModule(support)],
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
