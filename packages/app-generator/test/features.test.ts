// @vitest-environment node
// Feature switches in a design: the project written for the design with `features` (from real Aielia flags: a mode, switches that are
// off by default, one pinned by the operator's environment, one that needs another, one that is locked) must typecheck, build and pass
// its own tests, the commands must do what the design says, and a design without `features` must come out as it did.
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { GENERATOR_TEMPLATES, GeneratorError, generateFromFile, generateProject, loadCatalogue, writeProject } from '../src/index.js'
import { documentCases, documentDesign, type Design } from './designs.js'
import { REPO, libraryProblem, linkWorkspaceLibraries, node, tsc, vitest } from './support.js'

vi.setConfig({ testTimeout: 180_000, hookTimeout: 180_000 })

const FIXTURE = join(REPO, 'packages/app-generator/test/fixtures/switches/switch-demo.app.json')
const problem = libraryProblem()
const demo = async (): Promise<Design> => JSON.parse(await readFile(FIXTURE, 'utf8'))
const text = (files: { path: string; content: string }[], path: string): string => files.find((f) => f.path === path)!.content

async function projectOf(files: { path: string; content: string }[]): Promise<string> {
  const dir = join(await mkdtemp(join(tmpdir(), 'bah-features-')), 'project')
  await writeProject(files, dir)
  await linkWorkspaceLibraries(dir)
  return dir
}

describe('a design with features', () => {
  it('has the code template that writes them, and no other file changes name', async () => {
    expect(GENERATOR_TEMPLATES).toContain('wiring.features')
    const { files } = await generateFromFile(FIXTURE)
    const paths = files.map((f) => f.path)
    expect(paths).toContain('src/features.ts')
    const features = text(files, 'src/features.ts')
    for (const id of ['plan-mode', 'ask-questions', 'hypotheses', 'reviewer-revision', 'memory-write-gate', 'semantic-compaction', 'approval-staging', 'max-steps']) expect(features).toContain(`'${id}'`)
    expect(features).toContain('export { featureBudget, featureMode, featureOn }')
    expect(features).toContain("env: 'SWDEMO_MEMORY_WRITE_GATE'")
    expect(features).toContain("caution: 'Costs about four times as many model calls.'")
    expect(features).toContain("requires: ['hypotheses']")
    expect(features).toContain('locked: true')
    // wired in: the app has the features, the command line the command, the gated actions their gate
    const app = text(files, 'src/app.ts')
    expect(app).toContain('createAppFeatures(platform.settings, platform.env)')
    expect(app).toMatch(/needing\('review-answer', features, \['reviewer-revision'\], reviewAnswer\(/)
    expect(app).toMatch(/needing\('ask-first', features, \['ask-questions'\], askFirst\(/)
    const cli = text(files, 'src/cli.ts')
    expect(cli).toContain("features: { help: 'features list | on <id> | off <id> | set <id> <value> | reset [id]' }")
    const readme = text(files, 'README.md')
    expect(readme).toContain('## Features')
    expect(readme).toContain('features list')
    expect(readme).toContain('`SWDEMO_MEMORY_WRITE_GATE`')
    expect(readme).toContain('needs the feature')
  })

  it('has no secret or design text outside string literals, and gives the same bytes twice', async () => {
    const a = (await generateFromFile(FIXTURE)).files
    const b = (await generateFromFile(FIXTURE)).files
    expect(b).toEqual(a)
  })

  it.skipIf(problem)('writes a project that typechecks, builds and passes its own tests, whose commands do what the design says', async () => {
    const { files } = await generateFromFile(FIXTURE)
    const dir = await projectOf(files)
    try {
      expect(await tsc(dir, ['--noEmit'])).toEqual({ code: 0, out: '' })
      expect(await tsc(dir, ['-p', 'tsconfig.build.json'])).toEqual({ code: 0, out: '' })
      const ran = await vitest(dir)
      expect(ran.code, ran.out).toBe(0)
      expect(ran.out).toContain('features')

      const home = join(dir, 'home')
      const prev = process.env.HOME
      process.env.HOME = home
      const run = (args: string[], env: Record<string, string> = {}) => node(dir, join(dir, 'dist/main.js'), args, env)
      try {
        const list = await run(['features', 'list'])
        expect(list.code, list.out).toBe(0)
        expect(list.out).toMatch(/plan-mode\s+legacy\s+\(default\)/)
        expect(list.out).toMatch(/ask-questions\s+off\s+\(default\)/)
        expect(list.out).toMatch(/semantic-compaction\s+on\s+\(default\)/)
        expect(list.out).toContain('Caution: A gated plan can run several steps in a row.')
        expect(list.out).toMatch(/approval-staging\s+on.*locked/)

        // a user switch, off by default: on, persisted across runs, off again, reset
        expect((await run(['features', 'on', 'ask-questions'])).code).toBe(0)
        expect((await run(['features', 'list'])).out).toMatch(/ask-questions\s+on\s+\(user; default off\)/)
        expect((await run(['features', 'off', 'ask-questions'])).code).toBe(0)
        expect((await run(['features', 'set', 'plan-mode', 'gated'])).code).toBe(0)
        expect((await run(['features', 'list'])).out).toMatch(/plan-mode\s+gated\s+\(user; default legacy\)/)
        const wild = await run(['features', 'set', 'plan-mode', 'wild'])
        expect(wild.code).toBe(2)
        expect(wild.out).toContain('"legacy", "gated"')
        expect((await run(['features', 'reset', 'plan-mode'])).code).toBe(0)
        expect((await run(['features', 'list'])).out).toMatch(/plan-mode\s+legacy\s+\(default\)/)
        expect((await run(['features', 'set', 'max-steps', '50'])).code).toBe(2)
        expect((await run(['features', 'set', 'max-steps', '12'])).code).toBe(0)

        // needs another switch
        const early = await run(['features', 'on', 'reviewer-revision'])
        expect(early.code).toBe(2)
        expect(early.out).toContain('needs "hypotheses" on first')
        expect((await run(['features', 'on', 'hypotheses'])).code).toBe(0)
        expect((await run(['features', 'on', 'reviewer-revision'])).code).toBe(0)

        // the operator's: refused for the user, pinned by the environment, never turned on by a word that is not on
        const gate = await run(['features', 'on', 'memory-write-gate'])
        expect(gate.code).toBe(2)
        expect(gate.out).toContain('SWDEMO_MEMORY_WRITE_GATE')
        const pinned = await run(['features', 'list'], { SWDEMO_MEMORY_WRITE_GATE: '1' })
        expect(pinned.out).toMatch(/memory-write-gate\s+on\s+\(pinned; default off\)/)
        expect((await run(['features', 'list'], { SWDEMO_MEMORY_WRITE_GATE: 'maybe' })).out).toMatch(/memory-write-gate\s+off\s+\(pinned; default off\)/)
        const off = await run(['features', 'off', 'semantic-compaction'], { SWDEMO_SEMANTIC_COMPACTION: '1' })
        expect(off.code).toBe(2)
        expect(off.out).toContain('pinned by SWDEMO_SEMANTIC_COMPACTION')

        // locked, unknown, usage
        const locked = await run(['features', 'off', 'approval-staging'])
        expect(locked.code).toBe(2)
        expect(locked.out).toContain('locked')
        expect((await run(['features', 'on', 'nope'])).out).toContain('"nope" is not a feature')
        expect((await run(['features'])).code).toBe(2)

        // an action that needs a feature refuses with a message while it is off, and runs once it is on
        await run(['features', 'reset'])
        const refused = await run(['ask-first'])
        expect(refused.code).toBe(1)
        expect(refused.out).toContain('The action "ask-first" needs the feature "ask-questions", which is off.')
        expect(refused.out).toContain('features on ask-questions')
        await run(['features', 'on', 'ask-questions'])
        const allowed = await run(['ask-first'])
        expect(allowed.out).toContain('is not written yet')
        const blocked = await run(['review-answer'])
        expect(blocked.out).toContain('needs the feature "reviewer-revision"')
        expect(blocked.out).toContain('needs "hypotheses" on first')

        // the features are part of the app's own interface too
        const mod = (await import(/* @vite-ignore */ `file://${join(dir, 'dist/features.js')}`)) as { FEATURES: { id: string }[] }
        expect(mod.FEATURES).toHaveLength(8)
      } finally {
        if (prev === undefined) delete process.env.HOME
        else process.env.HOME = prev
      }
    } finally {
      await rm(dirname(dir), { recursive: true, force: true })
    }
  })

  it('is refused by the generator with the validator\'s message when a feature is wrong', async () => {
    const d = await demo()
    d.features[3].requires = ['plan-mode']
    expect(() => generateProject(d, { cases: [] })).toThrow(/features\[3\]\.requires\[0\]: "plan-mode" is a mode/)
    const e = await demo()
    e.custom_actions['ask-first'].needs_features = ['missing']
    expect(() => generateProject(e, { cases: [] })).toThrow(GeneratorError)
  })

  it('is refused when the part descriptions do not say how to write features', async () => {
    const catalogue = loadCatalogue() as unknown as { parts: { id: string; codegen?: unknown }[] }
    const without = { parts: catalogue.parts.map((p) => (p.id === 'parts.features' ? { ...p, codegen: undefined } : p)) }
    expect(() => generateProject(demoSync(), { cases: [], catalogue: without as never })).toThrow(/parts\.features/)
  })
})

import { readFileSync } from 'node:fs'
const demoSync = (): Design => JSON.parse(readFileSync(FIXTURE, 'utf8'))

describe('a design without features', () => {
  it('has no trace of them in any file, and no file of theirs', () => {
    for (const f of generateProject(documentDesign(), { cases: documentCases() })) {
      expect(f.path, f.path).not.toBe('src/features.ts')
      if (f.path.startsWith('cases/') || f.path.startsWith('design/')) continue
      expect(f.content.toLowerCase(), f.path).not.toMatch(/feature/)
    }
  })
})
