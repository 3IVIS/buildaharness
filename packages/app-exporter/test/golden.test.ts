// @vitest-environment node
// The files the exporter writes itself (not the compilers' code, which has its own goldens) equal the stored ones.
// UPDATE_GOLDENS=1 npx vitest run test/golden.test.ts rewrites them; read the diff before committing.
import { mkdirSync, readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { exportDesign } from '../src/index.js'

const here = join(dirname(fileURLToPath(import.meta.url)), 'golden')
const dir = join(here, 'doc-triage')
/** A frozen copy of the document app's design, so the goldens move only when the exporter does. */
const input = JSON.parse(readFileSync(join(here, 'doc-triage.app.json'), 'utf8'))
const OWN = (path: string): boolean => /^(flows\/|host\/steps\.ts|host\/host\.ts|manifest\.json|export\.json|README\.md|design\/)/.test(path)

describe('the golden export of the document app (langgraph)', () => {
  const result = exportDesign(input, { runtime: 'langgraph' })
  const own = result.files.filter((f) => OWN(f.path))

  if (process.env.UPDATE_GOLDENS === '1') {
    it('rewrites the goldens', () => {
      for (const f of own) {
        mkdirSync(dirname(join(dir, f.path)), { recursive: true })
        writeFileSync(join(dir, f.path), f.content)
      }
    })
  }

  it.each(own.map((f) => [f.path, f.content]))('%s', (path, content) => {
    expect(existsSync(join(dir, path!)), `no golden for ${path}; run with UPDATE_GOLDENS=1`).toBe(true)
    expect(content).toBe(readFileSync(join(dir, path!), 'utf8'))
  })

  it('has no golden that the exporter no longer writes', () => {
    const stored = (d: string, prefix = ''): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? stored(join(d, e.name), `${prefix}${e.name}/`) : [`${prefix}${e.name}`]))
    expect(stored(dir).sort()).toEqual(own.map((f) => f.path).sort())
  })
})
