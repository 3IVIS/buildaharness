// @vitest-environment node
// The TypeScript compiler must generate exactly what the Python adapter generated (the golden files).
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compileMaf } from './maf'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../..')
const flows = ['flows', 'packages/compiler/fixtures/flows'].flatMap((dir) =>
  readdirSync(join(ROOT, dir)).filter((f) => f.endsWith('.json')).map((f) => ({ name: f.replace(/\.json$/, ''), path: join(ROOT, dir, f) })),
)
const GOLDEN = join(ROOT, 'packages/compiler/fixtures/golden/microsoft_agent_framework')

describe('Microsoft Agent Framework output matches the golden files', () => {
  it('has a flow for every golden file', () => {
    expect(flows.map((f) => `${f.name}.py.golden`).sort()).toEqual(readdirSync(GOLDEN).sort())
  })

  it.each(flows)('$name', ({ name, path }) => {
    const golden = readFileSync(join(GOLDEN, `${name}.py.golden`), 'utf8')
    expect(compileMaf(JSON.parse(readFileSync(path, 'utf8'))).code).toBe(golden)
  })
})
