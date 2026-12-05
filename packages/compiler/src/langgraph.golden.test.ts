// @vitest-environment node
// The TypeScript compiler must generate exactly what the Python adapter generated (the golden files).
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compileLangGraph } from './langgraph'
import { SpecError } from './check-shape'
import type { RawSpec } from './types'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../..')
const flows = ['flows', 'packages/compiler/fixtures/flows'].flatMap((dir) =>
  readdirSync(join(ROOT, dir)).filter((f) => f.endsWith('.json')).map((f) => ({ name: f.replace(/\.json$/, ''), path: join(ROOT, dir, f) })),
)

describe('LangGraph output matches the golden files', () => {
  it.each(flows)('$name', ({ name, path }) => {
    const golden = readFileSync(join(ROOT, 'packages/compiler/fixtures/golden/langgraph', `${name}.py.golden`), 'utf8')
    expect(compileLangGraph(JSON.parse(readFileSync(path, 'utf8'))).code).toBe(golden)
  })
})

// Branches no golden flow reaches. langgraph.cases.json holds what the Python compiler generated for each spec, with
// its constant block of runtime helpers (which the golden files cover) written as <helpers>.
interface Cases {
  cases: { name: string; spec: RawSpec; code: string; warnings: string[] }[]
  errors: { name: string; spec: RawSpec }[]
}
const { cases, errors }: Cases = JSON.parse(readFileSync(join(ROOT, 'packages/compiler/src/langgraph.cases.json'), 'utf8'))

const plain = compileLangGraph({ nodes: [{ id: 'a', type: 'input' }] }).code
// the helpers end where the state section starts, less the newline that joins the two sections
const helpers = plain.slice(plain.indexOf('# ─── Runtime helpers'), plain.indexOf('# ─── State ───') - 1)

describe('LangGraph branches beyond the golden flows match the Python compiler', () => {
  it.each(cases)('$name', ({ spec, code, warnings }) => {
    const result = compileLangGraph(spec)
    expect(result.code.replace(helpers, () => '<helpers>')).toBe(code)
    expect(result.warnings).toEqual(warnings)
  })

  it.each(errors)('refuses $name', ({ spec }) => {
    expect(() => compileLangGraph(spec)).toThrow(SpecError)
  })
})
