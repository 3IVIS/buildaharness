// @vitest-environment node
// The TypeScript compiler must generate exactly what the Python adapter generated (the golden files).
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compileMastra } from './mastra'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../..')
const flows = ['flows', 'packages/compiler/fixtures/flows'].flatMap((dir) =>
  readdirSync(join(ROOT, dir)).filter((f) => f.endsWith('.json')).map((f) => ({ name: f.replace(/\.json$/, ''), path: join(ROOT, dir, f) })),
)

describe('Mastra output matches the golden files', () => {
  it.each(flows)('$name', ({ name, path }) => {
    const golden = readFileSync(join(ROOT, 'packages/compiler/fixtures/golden/mastra', `${name}.js.golden`), 'utf8')
    expect(compileMastra(JSON.parse(readFileSync(path, 'utf8'))).code).toBe(golden)
  })
})
