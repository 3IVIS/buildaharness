// Every flow the export baseline compiles (adapter/tests/test_export_baseline.py) is a valid FlowSpec,
// and together they use every node type, so no type can be added without an export result, or a line in
// spec/support.json saying no export implements it (every compiler must then refuse it).
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { FlowSpec, Node, HarnessNode } from './schema'
import support from '../../spec/support.json'

const ROOT = join(__dirname, '../..')
const dirs = ['flows', 'packages/compiler/fixtures/flows']
const flows = dirs.flatMap((d) => readdirSync(join(ROOT, d)).filter((f) => f.endsWith('.json')).map((f) => join(d, f)))
const read = (f: string) => JSON.parse(readFileSync(join(ROOT, f), 'utf8'))

describe('export baseline flows', () => {
  it.each(flows)('%s is a valid FlowSpec', (f) => {
    const r = FlowSpec.safeParse(read(f))
    expect(r.success ? [] : r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`)).toEqual([])
  })

  it('cover every node type', () => {
    const used = new Set(flows.flatMap((f) => (read(f).nodes as { type: string }[]).map((n) => n.type)))
    const all = [...Node.options, ...HarnessNode.options].map((o) => o.shape.type.value as string)
    expect(all.filter((t) => !used.has(t))).toEqual(Object.keys(support.not_exported))
  })
})
