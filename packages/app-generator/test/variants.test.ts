// @vitest-environment node
// Designs that use the options the document app does not: the project written for each must typecheck, build and pass its own tests.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { vi, describe, expect, it } from 'vitest'
import { generateProject, writeProject } from '../src/index.js'
import { pathToFileURL } from 'node:url'
import { documentDesign, kitchenSinkDesign, listOnlyDesign, nestedEntryDesign, type Design } from './designs.js'
import { libraryProblem, linkWorkspaceLibraries, node, tsc, vitest } from './support.js'

// builds and typechecks whole generated projects: the root run's default of 5 s is too short
vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 })

const problem = libraryProblem()

async function project(design: Design): Promise<{ dir: string; files: Record<string, string> }> {
  const dir = join(await mkdtemp(join(tmpdir(), 'bah-variant-')), 'project')
  const files = generateProject(design, { cases: [] })
  await writeProject(files, dir)
  await linkWorkspaceLibraries(dir)
  return { dir, files: Object.fromEntries(files.map((f) => [f.path, f.content])) }
}

describe.skipIf(problem)(`designs with other options${problem ? ` (skipped: ${problem})` : ''}`, () => {
  it('writes a project for the document app turned inside out that typechecks, builds and passes its own tests', async () => {
    const { dir, files } = await project(kitchenSinkDesign())
    try {
      const typed = await tsc(dir, ['--noEmit'])
      expect(typed.out).toBe('')
      expect(typed.code).toBe(0)
      expect(await tsc(dir, ['-p', 'tsconfig.build.json'])).toEqual({ code: 0, out: '' })
      const ran = await vitest(dir)
      expect(ran.code, ran.out).toBe(0)
      // what the options became
      expect(files['src/decisions/move.ts']).toContain('protectedFolders: [')
      expect(files['src/decisions/move.ts']).toContain('fingerprint')
      expect(files['src/node-ports.ts']).toContain('nodeFileFingerprint')
      expect(files['src/ports.ts']).toContain('excludingGate(')
      expect(files['src/judgements/needs-action.ts']).toContain('concurrency: 2')
      expect(files['src/actions/review.ts']).toMatch(/if \(quick !== true\) \{\n\s+\/\/ judge/) // the empty side of the if/else is left out
      expect(files['src/actions/review.ts']).toContain('let recheck!:')
      const help = await node(dir, join(dir, 'dist/main.js'), ['review', '--help'])
      expect(help.out).toContain('--quick')
      expect(help.out).toContain('--mode')
    } finally {
      await rm(dirname(dir), { recursive: true, force: true })
    }
  })

  it('keeps the free text of a design as text: quotes, comment endings, line breaks and template syntax do not become code', async () => {
    const evil = "x'; process.exit(7); //\n*/ process.exit(8); /*`${process.exit(9)}\u2028"
    // names are checked by the design format (node ids and action names cannot hold such characters); free text is not
    const d = documentDesign()
    d.identity.name = evil
    d.settings.folder.help = evil
    d.settings.backend.help = evil
    d.actions.review.description = evil
    d.actions.move.description = evil
    d.judgements.needs_action.system = evil + ' Answer with JSON. Another sentence.'
    delete d.cases
    const { dir, files } = await project(d)
    try {
      const typed = await tsc(dir, ['--noEmit'])
      expect(typed.out).toBe('')
      expect(await tsc(dir, ['-p', 'tsconfig.build.json'])).toEqual({ code: 0, out: '' })
      const ran = await vitest(dir)
      expect(ran.code, ran.out).toBe(0)
      // the prompt is the design's text, character for character
      const { PROMPT } = (await import(/* @vite-ignore */ pathToFileURL(join(dir, 'dist/judgements/needs-action.js')).href)) as { PROMPT: string }
      expect(PROMPT).toBe(d.judgements.needs_action.system)
      // and the comments hold no line break of the design's, which would end them
      for (const [path, f] of Object.entries(files)) if (/\.(ts|md)$/.test(path)) expect(f, path).not.toContain('\u2028')
    } finally {
      await rm(dirname(dir), { recursive: true, force: true })
    }
  })

  it('writes a project for an app with no model, no decision and no case', async () => {
    const { dir, files } = await project(listOnlyDesign())
    try {
      expect(await tsc(dir, ['--noEmit'])).toEqual({ code: 0, out: '' })
      expect(await tsc(dir, ['-p', 'tsconfig.build.json'])).toEqual({ code: 0, out: '' })
      const ran = await vitest(dir)
      expect(ran.code, ran.out).toBe(0)
      expect(Object.keys(files)).not.toContain('src/model.ts')
      expect((await node(dir, join(dir, 'dist/main.js'), ['--version'])).out).toBe('1.2.3\n')
    } finally {
      await rm(dirname(dir), { recursive: true, force: true })
    }
  })
  it('writes a project whose judgement drops a bad nested entry like a bad flat one, and keeps the good one with its list', async () => {
    const { dir } = await project(nestedEntryDesign())
    try {
      expect(await tsc(dir, ['--noEmit'])).toEqual({ code: 0, out: '' })
      expect(await tsc(dir, ['-p', 'tsconfig.build.json'])).toEqual({ code: 0, out: '' })
      const mod = (await import(/* @vite-ignore */ pathToFileURL(join(dir, 'dist/judgements/needs-action.js')).href)) as Record<string, any>
      const { readBatchEntries } = (await import(/* @vite-ignore */ pathToFileURL(join(dir, 'node_modules/@buildaharness/runtime/dist/index.js')).href)) as { readBatchEntries: (t: string, k: string, s: unknown) => any[] }
      const ok = { documentId: 'a.md', needsAction: true, reason: 'r', summary: 'short', items: [{ what: 'send', owner: 'Ann', due: 'Fri' }] }
      const answer = JSON.stringify({ [mod.NEEDS_ACTION.listKey]: [ok, { ...ok, documentId: 'b.md', summary: 'x'.repeat(201) }, { ...ok, documentId: 'c.md', items: [{ what: 'send' }] }, { ...ok, documentId: 'd.md', items: Array.from({ length: 6 }, () => ok.items[0]) }] })
      expect(readBatchEntries(answer, mod.NEEDS_ACTION.listKey, mod.NeedsActionEntry).map((e: any) => e.documentId)).toEqual(['a.md'])
    } finally {
      await rm(dirname(dir), { recursive: true, force: true })
    }
  })
})
