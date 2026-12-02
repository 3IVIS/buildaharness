// @vitest-environment node
// An action built from the shared report part (the meeting digest of the proof) and an action the person writes (custom_actions): the
// project written for each must typecheck, build and pass its own tests, and what is theirs is never overwritten.
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import { GENERATOR_TEMPLATES, GeneratorError, generateFromFile, generateProject, loadCatalogue, writeProject } from '../src/index.js'
import { main } from '../src/cli.js'
import { documentCases, documentDesign, type Design } from './designs.js'
import { REPO, libraryProblem, linkWorkspaceLibraries, node, tsc, vitest } from './support.js'

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 })

const FIXTURE = join(REPO, 'packages/app-generator/test/fixtures/meeting-digest/meeting-digest.app.json')
const problem = libraryProblem()
const meeting = async (): Promise<Design> => JSON.parse(await readFile(FIXTURE, 'utf8'))

async function projectOf(files: { path: string; content: string }[]): Promise<string> {
  const dir = join(await mkdtemp(join(tmpdir(), 'bah-report-')), 'project')
  await writeProject(files, dir)
  await linkWorkspaceLibraries(dir)
  return dir
}

/** A design with one action of the document app turned into something that has a hand-written action beside it. */
function withCustom(): Design {
  const d = documentDesign()
  delete d.cases
  d.custom_actions = {
    'archive-old': {
      description: 'Move notes older than some days into a folder.',
      stop: 'soft',
      input: { type: 'object', properties: { days: { type: 'integer', description: 'how old, in days' }, dry: { type: 'boolean' }, mode: { type: 'string', enum: ['copy', 'move'] } }, required: ['days'] },
      output: { type: 'object', properties: { moved: { type: 'number' }, where: { type: 'string' }, dry: { type: 'boolean' } }, required: ['moved'] },
    },
  }
  return d
}

describe('the report step in a generated app', () => {
  it('has a code template that the generator has, and no hand-written code in the action', async () => {
    expect(GENERATOR_TEMPLATES).toContain('step.write_report')
    const { files } = await generateFromFile(FIXTURE)
    const text = files.find((f) => f.path === 'src/actions/digest.ts')!.content
    expect(text).toContain('await writeReport(notes, documentJudgeParts(')
    expect(text).toContain("groupBy: 'owner'")
    expect(text).toContain("itemsField: 'items'")
    expect(text).toContain("title: 'Action items'")
    expect(text).not.toMatch(/ready\(|ask|judgeBatch/) // writes a file, asks no model, needs no key
    expect(files.some((f) => f.yours)).toBe(false)
    const app = files.find((f) => f.path === 'src/app.ts')!.content
    expect(app).toContain('settingNotesFolder: config.notesFolder')
    expect(app).toContain('settingDigestFile: config.digestFile')
  })

  it.skipIf(problem)('writes a project that typechecks, builds and passes its own tests, with the digest cases', async () => {
    const { files } = await generateFromFile(FIXTURE)
    expect(files.filter((f) => f.path.startsWith('cases/'))).toHaveLength(5)
    const dir = await projectOf(files)
    try {
      expect(await tsc(dir, ['--noEmit'])).toEqual({ code: 0, out: '' })
      expect(await tsc(dir, ['-p', 'tsconfig.build.json'])).toEqual({ code: 0, out: '' })
      const ran = await vitest(dir)
      expect(ran.code, ran.out).toBe(0)
      expect(ran.out).toContain('cases.test.ts  (5 tests)')
    } finally {
      await rm(dirname(dir), { recursive: true, force: true })
    }
  })

  it.skipIf(problem)('writes the report from the command line, and never replaces a file it did not write', async () => {
    const { files } = await generateFromFile(FIXTURE)
    const dir = await projectOf(files)
    try {
      expect(await tsc(dir, ['-p', 'tsconfig.build.json'])).toEqual({ code: 0, out: '' })
      const notes = join(dir, 'notes')
      await mkdir(notes)
      await writeFile(join(notes, 'a.md'), 'Ann fixes it.')
      const home = join(dir, 'home')
      const run = (args: string[]) => node(dir, join(dir, 'dist/main.js'), args)
      const prev = process.env.HOME
      process.env.HOME = home
      try {
        expect((await run(['config', 'set', 'notesFolder', notes])).code).toBe(0)
        const first = await run(['digest'])
        expect(first.code, first.out).toBe(0)
        expect(first.out).toContain('Report written:')
        expect(first.out).toContain('Items with no answer yet: 1.')
        expect(await readFile(join(notes, 'digest.md'), 'utf8')).toMatch(/^<!-- report: written by the app/)
        await run(['digest']) // replaces its own report
        await writeFile(join(notes, 'digest.md'), 'my own text')
        const again = await run(['digest'])
        expect(again.code).toBe(1)
        expect(again.out).toContain('not a report this app wrote')
        expect(await readFile(join(notes, 'digest.md'), 'utf8')).toBe('my own text')
      } finally {
        if (prev === undefined) delete process.env.HOME
        else process.env.HOME = prev
      }
    } finally {
      await rm(dirname(dir), { recursive: true, force: true })
    }
  })

  it('refuses a design with a report step that the validator refuses, with the path', () => {
    return meeting().then((d) => {
      d.actions.digest.flow.nodes[2].config.group_by = 'nope'
      expect(() => generateProject(d, { cases: [] })).toThrow(/actions\.digest\.flow\.nodes\[2\]\.config\.group_by: "nope" is not a single value/)
    })
  })

  it('is refused when the catalogue has no template for it', async () => {
    const catalogue = loadCatalogue() as unknown as { parts: { id: string; codegen?: unknown }[] }
    const without = { parts: catalogue.parts.map((p) => (p.id === 'parts.report_file' ? { ...p, codegen: undefined } : p)) }
    const d = await meeting()
    expect(() => generateProject(d, { cases: [], catalogue: without as never })).toThrow(/parts\.report_file" has no code template/)
  })
})

describe('an action the person writes', () => {
  it('is a stub with the shape of the design, marked as theirs, and wired in like any action', () => {
    const files = generateProject(withCustom(), { cases: [] })
    const stub = files.find((f) => f.path === 'src/actions/archive-old.ts')!
    expect(stub.yours).toBe(true)
    expect(files.filter((f) => f.yours)).toHaveLength(1)
    expect(stub.content).toContain('YOURS TO WRITE')
    expect(stub.content).toMatch(/days: z\.number\(\)\.int\(\)/)
    expect(stub.content).toMatch(/mode: z\.enum\(\['copy', 'move'\]\)\.optional\(\)/)
    expect(stub.content).toMatch(/moved: number/)
    expect(stub.content).toMatch(/where\?: string/)
    expect(stub.content).toContain("stop: 'soft'")
    const app = files.find((f) => f.path === 'src/app.ts')!.content
    expect(app).toContain("'archive-old': archiveOld({ config, fs })")
    const cli = files.find((f) => f.path === 'src/cli.ts')!.content
    expect(cli).toContain("'archive-old': { help: 'Move notes older than some days into a folder.', options:")
    expect(files.find((f) => f.path === 'README.md')!.content).toContain('## Actions written by hand')
  })

  it('does not change a design that has none: the files are the same as before', () => {
    const plain = documentDesign()
    expect(generateProject(plain, { cases: documentCases() }).some((f) => f.yours)).toBe(false)
    expect(generateProject(plain, { cases: documentCases() }).find((f) => f.path === 'README.md')!.content).not.toContain('written by hand')
  })

  it('is refused when its name is an action or a command, with the path', () => {
    const d = withCustom()
    d.custom_actions.list = d.custom_actions['archive-old']
    expect(() => generateProject(d, { cases: [] })).toThrow(/custom_actions\.list: "list" is also in actions/)
    const e = withCustom()
    e.custom_actions.help = e.custom_actions['archive-old']
    expect(() => generateProject(e, { cases: [] })).toThrow(/custom_actions\.help: .* already has/)
  })

  it('may be run by a case of the design', () => {
    const d = withCustom()
    const files = generateProject(d, { cases: [{ name: 'a.json', text: JSON.stringify({ case_version: '0.1', name: 'x', steps: [{ run: 'archive-old', input: { days: 3 } }], expect: {} }) }] })
    expect(files.some((f) => f.path === 'cases/a.json')).toBe(true)
  })

  it.skipIf(problem)('writes a project that typechecks, builds and passes its own tests, whose stub says it is not written', async () => {
    const files = generateProject(withCustom(), { cases: [] })
    const dir = await projectOf(files)
    try {
      expect(await tsc(dir, ['--noEmit'])).toEqual({ code: 0, out: '' })
      expect(await tsc(dir, ['-p', 'tsconfig.build.json'])).toEqual({ code: 0, out: '' })
      const ran = await vitest(dir)
      expect(ran.code, ran.out).toBe(0)
      const help = await node(dir, join(dir, 'dist/main.js'), ['archive-old', '--help'])
      expect(help.out).toContain('--days')
      expect(help.out).toContain('--dry')
      const mod = (await import(/* @vite-ignore */ pathToFileURL(join(dir, 'dist/actions/archive-old.js')).href)) as { archiveOld: (d: unknown) => { run(i: unknown): Promise<unknown> } }
      await expect(mod.archiveOld({}).run({ days: 3 })).rejects.toThrow('The action "archive-old" is not written yet. Write it in src/actions/archive-old.ts.')
    } finally {
      await rm(dirname(dir), { recursive: true, force: true })
    }
  })

  it('is reported by --check as present or not there yet, and a project folder is never overwritten', async () => {
    const root = await mkdtemp(join(tmpdir(), 'bah-check-'))
    try {
      const design = join(root, 'x.app.json')
      await writeFile(design, JSON.stringify(withCustom()))
      const say = async (args: string[]): Promise<{ code: number; out: string; err: string }> => {
        let out = ''
        let err = ''
        const code = await main(args, (t) => void (out += t), (t) => void (err += t))
        return { code, out, err }
      }
      const out = join(root, 'project')
      const plain = await say([design, '--check'])
      expect(plain.out).toContain('src/actions/archive-old.ts: yours (written once as a stub, never overwritten)')
      expect((await say([design, '--check', '--out', out])).out).toContain(': not there yet')
      expect((await say([design, '--out', out])).code).toBe(0)
      expect((await say([design, '--check', '--out', out])).out).toContain('src/actions/archive-old.ts: yours (written once as a stub, never overwritten): present')
      // the person writes it; generating again into that folder refuses and touches nothing
      const body = join(out, 'src/actions/archive-old.ts')
      await writeFile(body, '// my own code\n')
      const again = await say([design, '--out', out])
      expect(again.code).toBe(1)
      expect(again.err).toContain('is not empty')
      expect(await readFile(body, 'utf8')).toBe('// my own code\n')
      expect((await say([design, '--check', '--out', out])).out).toContain(': present')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('is refused by an export of the design', async () => {
    const { validateDesign } = await import('@buildaharness/flow-spec/design')
    const result = validateDesign(withCustom(), loadCatalogue(), { exportTo: ['langgraph'] })
    expect(result.ok).toBe(false)
    expect(!result.ok && result.issues.some((i) => i.path === 'custom_actions.archive-old')).toBe(true)
  })
})

describe('the generator error type', () => {
  it('is the one thrown', async () => {
    const d = await meeting()
    delete d.settings.digestFile
    expect(() => generateProject(d, { cases: [] })).toThrow(GeneratorError)
  })
})
