// @vitest-environment node
// The browser target: what it writes, that what a page imports needs no Node, and that the project it writes typechecks and passes its own tests.
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { generateFromFile, writeProject } from '../src/index.js'
import { main } from '../src/cli.js'
import { NOTES_DESIGN, REPO, REFERENCE_DESIGN, libraryProblem, linkWorkspaceLibraries, tsc, vitest } from './support.js'

const designs = [
  REFERENCE_DESIGN,
  NOTES_DESIGN,
  join(REPO, 'packages/app-generator/examples/support-triage/design/support-triage.app.json'),
  ...['meeting-minutes', 'note-editor', 'reading-list', 'ticket-desk'].map((n) => join(REPO, `packages/app-generator/examples/${n}/design/${n}.app.json`)),
].filter((p) => existsSync(p))

const NODE_ONLY = ['src/cli.ts', 'src/main.ts', 'src/node-ports.ts', 'src/index.ts', 'test/cli.test.ts']

/** Every file reachable from an entry through relative imports, from the generated files themselves. */
function closure(files: Map<string, string>, entry: string, seen = new Set<string>()): Set<string> {
  if (seen.has(entry)) return seen
  seen.add(entry)
  const text = files.get(entry)
  if (text === undefined) throw new Error(`${entry} is imported and was not generated`)
  for (const m of text.matchAll(/(?:from|import)\s+['"](\.[^'"]+)['"]/g)) closure(files, join(dirname(entry), m[1]!.replace(/\.js$/, '.ts')).replace(/\\/g, '/'), seen)
  return seen
}

describe('--target', () => {
  it.each(designs.map((d) => [d]))('%s: node is unchanged in kind, browser writes no command line, both writes both', async (design) => {
    const node = new Map((await generateFromFile(design)).files.map((f) => [f.path, f.content]))
    const browser = new Map((await generateFromFile(design, { target: 'browser' })).files.map((f) => [f.path, f.content]))
    const both = new Map((await generateFromFile(design, { target: 'both' })).files.map((f) => [f.path, f.content]))
    expect(node.has('src/browser.ts')).toBe(false)
    expect(node.has('src/core.ts')).toBe(false)
    expect(node.has('src/node-ports.ts')).toBe(true)
    for (const p of NODE_ONLY) expect(browser.has(p), p).toBe(false)
    for (const p of ['src/core.ts', 'src/browser.ts', 'test/browser.test.ts', 'src/ports.ts', 'src/app.ts']) expect(browser.has(p), p).toBe(true)
    for (const p of [...node.keys(), ...browser.keys()]) expect(both.has(p), p).toBe(true)
    // what a page imports reaches no Node module and not app-node, in any design
    const hasCases = browser.has('src/browser-cases.ts')
    expect(hasCases).toBe(browser.has('src/case-target.ts'))
    if (hasCases) expect(browser.get('src/browser-cases.ts')).toContain('export async function observeCases')
    for (const entry of ['src/core.ts', 'src/browser.ts', ...(hasCases ? ['src/browser-cases.ts'] : [])]) {
      for (const file of closure(browser, entry)) {
        expect(browser.get(file), file).not.toMatch(/from ['"]node:|@buildaharness\/app-node/)
      }
    }
    expect(JSON.parse(browser.get('package.json')!).bin).toBeUndefined()
    expect(JSON.parse(browser.get('package.json')!).dependencies['@buildaharness/app-node']).toBeUndefined()
    expect(Object.keys(JSON.parse(both.get('package.json')!).exports)).toEqual(['.', './browser'])
  })

  it('the command line takes --target and refuses another value', async () => {
    const out: string[] = []
    const err: string[] = []
    expect(await main([REFERENCE_DESIGN, '--target', 'both', '--check'], (t) => void out.push(t), (t) => void err.push(t))).toBe(0)
    expect(out.join('')).toContain('can be generated')
    expect(await main([REFERENCE_DESIGN, '--target', 'web', '--check'], () => undefined, (t) => void err.push(t))).toBe(2)
    expect(err.join('')).toContain('--target is node, browser or both')
  })

  const problem = libraryProblem() ?? (existsSync(join(REPO, 'packages/runtime/dist/browser.js')) ? undefined : 'packages/runtime/dist/browser.js is not built')
  it.skipIf(problem).each([[REFERENCE_DESIGN, 'browser'], [REFERENCE_DESIGN, 'both'], [NOTES_DESIGN, 'browser'], [join(REPO, 'packages/app-generator/examples/meeting-minutes/design/meeting-minutes.app.json'), 'both']] as const)('%s with target %s typechecks and passes its own tests', async (design, target) => {
    const dir = join(await mkdtemp(join(tmpdir(), 'bah-browser-target-')), 'project')
    try {
      await writeProject((await generateFromFile(design, { target })).files, dir)
      await linkWorkspaceLibraries(dir)
      expect(await tsc(dir, ['--noEmit'])).toEqual({ code: 0, out: '' })
      const ran = await vitest(dir)
      expect(ran.code, ran.out).toBe(0)
      expect(ran.out).toContain('browser.test.ts')
    } finally {
      await rm(dirname(dir), { recursive: true, force: true })
    }
  }, 180_000)
})

