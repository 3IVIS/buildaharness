// @vitest-environment node
// The Mastra export imports its code steps from one module instead of calling the node service (compiler option `code_nodes`).
// The note-check design (the generator's second example) is the one with no decision, so it is the one Mastra can carry whole.
import { existsSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { exportDesign } from '../src/index.js'
import { exportDesign, notes } from './designs.js'

const here = join(dirname(fileURLToPath(import.meta.url)), 'golden')
const dir = join(here, 'note-check-mastra')
const OWN = (path: string): boolean => /^(flows\/|host\/mastra-steps\.ts|host\/steps\.ts|mastra\/|package\.json|manifest\.json|export\.json|README\.md|design\/)/.test(path)

/** The design's temperature is 0.2; the compilers ask at 0 and the exporter refuses anything else. */
const atZero = (): any => {
  const d = notes()
  d.judgements.keep_or_drop.temperature = 0
  return d
}

describe('the Mastra export of the note-check design', () => {
  const result = exportDesign(atZero(), { runtime: 'mastra' })
  const file = (path: string): string => result.files.find((f) => f.path === path)!.content

  it('writes one module per flow, the steps module source and a package.json, and no Python and no host.ts', () => {
    expect(result.flows.map((f) => [f.name, f.file])).toEqual([
      ['check', 'mastra/check.mjs'],
      ['notes', 'mastra/notes.mjs'],
    ])
    const paths = result.files.map((f) => f.path)
    expect(paths).toContain('host/mastra-steps.ts')
    expect(paths).toContain('package.json')
    expect(paths.some((p) => p.endsWith('.py') || p === 'host/host.ts')).toBe(false)
  })

  it('imports the steps from the bundled module and never calls the node service', () => {
    for (const f of result.flows) {
      const code = file(f.file)
      expect(code.startsWith("import { createStep, createWorkflow } from '@mastra/core'\n")).toBe(true)
      expect(code).toContain('import * as _codeNodes from "../host/mastra-steps.mjs"')
      expect(code).not.toMatch(/NODE_SERVICE|\/v1\/run|not yet configured|stub/)
    }
  })

  it('names, in the steps module, exactly the code steps the flows call', () => {
    const steps = file('host/mastra-steps.ts')
    const exported = [...steps.matchAll(/^export const (\w+) = step\("([^"]+)"\)$/gm)].map((m) => [m[1], m[2]])
    expect(exported.length).toBeGreaterThan(0)
    for (const [name, id] of exported) expect(name).toBe(id!.replace(/[^A-Za-z0-9_$]/g, '_'))
    const mapped = JSON.parse(file('manifest.json')).nodes.filter((n: any) => n.kind === 'code').map((n: any) => n.id).sort()
    expect(exported.map((e) => e[1])).toEqual(mapped)
    // the model node's answer is generated code in the flow, never a step
    expect(exported.some((e) => e[1]!.endsWith('.judge'))).toBe(false)
  })

  it('asks for the packages the compiled code imports', () => {
    const pkg = JSON.parse(file('package.json'))
    expect(pkg.type).toBe('module')
    expect(Object.keys(pkg.dependencies)).toEqual(['@ai-sdk/openai', '@mastra/core', 'ai', 'zod'])
  })

  it('has a README that says there is no node service and no decision', () => {
    const readme = file('README.md')
    expect(readme).toContain('Mastra export')
    expect(readme).toContain('there is no node service')
    expect(readme).not.toContain('service/service.mjs')
  })

  it('gives the same bytes every time', () => {
    expect(exportDesign(atZero(), { runtime: 'mastra' }).files).toEqual(result.files)
  })

  it('refuses the design as it stands, for its temperature', () => {
    expect(() => exportDesign(notes(), { runtime: 'mastra' })).toThrow(/temperature 0/)
  })

  describe('the files the exporter writes itself equal the stored ones (UPDATE_GOLDENS=1 rewrites them)', () => {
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
  })
})
