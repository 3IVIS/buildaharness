// @vitest-environment node
// The reading-list example (newcomer test 5): a chat assistant over a folder of book notes with memory gated by a feature, a commands table,
// plans and goals, `config.rules`, and `record_ops` over one hand-written module function (with declared cases, so the generator writes the test). Its tools are read-only folder tools and its loop
// keeps a pause store but holds nothing, which the generator used to turn into a project that did not typecheck. The one hand-written file is
// the module function (rating.filled.txt); the generator writes a typed stub for it.
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { generateProject, writeProject } from '../src/index.js'
import { REPO, libraryProblem, linkWorkspaceLibraries, tsc, vitest } from './support.js'

vi.setConfig({ testTimeout: 180_000, hookTimeout: 180_000 })

const EXAMPLE = join(REPO, 'packages/app-generator/examples/reading-list')
const problem = libraryProblem()

const load = async () => ({
  design: JSON.parse(await readFile(join(EXAMPLE, 'design/reading-list.app.json'), 'utf8')),
  cases: await Promise.all((await readdir(join(EXAMPLE, 'cases'))).filter((n) => n.endsWith('.json')).map(async (name) => ({ name, text: await readFile(join(EXAMPLE, 'cases', name), 'utf8') }))),
  rating: await readFile(join(EXAMPLE, 'rating.filled.txt'), 'utf8'),
})

describe('the reading-list example', () => {
  it('writes a stub for the hand-written module, typed as the design says, and nothing else is left to write', async () => {
    const { design, cases } = await load()
    const files = generateProject(design, { cases })
    expect(files.filter((f) => f.yours).map((f) => f.path)).toEqual(['src/app/rating.ts'])
    const stub = files.find((f) => f.path === 'src/app/rating.ts')!.content
    expect(stub).toContain('export function rateBook<B>(_record: B, ..._args: [stars: number]): OpOutcome<B, number>')
    expect(stub).toContain('rateBook is not written yet')
    // a loop with a pause store and no held tool has nothing to approve
    expect(files.some((f) => f.path === 'src/actions/approve.ts')).toBe(false)
    const chat = files.find((f) => f.path === 'src/chat.ts')!.content
    expect(chat).not.toContain('answerHeld')
    // the design's config.rules is tested by the generated config test
    expect(files.find((f) => f.path === 'test/config.test.ts')!.content).toContain('The anthropic provider needs an API key.')
    // and where a configuration is loaded: the command line refuses a saved configuration that breaks it, and the settings file exports the check
    expect(files.find((f) => f.path === 'src/settings.ts')!.content).toContain('export function configProblem(config: Config)')
    expect(files.find((f) => f.path === 'src/cli.ts')!.content).toContain('const problem = configProblem(config)')
    expect(files.find((f) => f.path === 'test/cli.test.ts')!.content).toContain('refuses to start on a saved configuration that breaks a rule of the design')
    expect(files.find((f) => f.path === 'test/config.test.ts')!.content).toContain('configProblem(settings.resolve({"provider":"anthropic"} as never).config)')
    // plans and goals are commands of the generated app (over the existing parts), not code to write
    expect(chat).toContain('planAdd(criteria: string, steps?: string)')
    expect(chat).toContain('goalAdd(text: string, focus: boolean)')
    const cli = files.find((f) => f.path === 'src/cli.ts')!.content
    for (const name of ['plan-show', 'plan-add', 'plan-approve', 'plan-decline', 'plan-done', 'goal-list', 'goal-add', 'goal-focus', 'goal-abandon']) expect(cli).toContain(`${JSON.stringify(name).replace(/"/g, "'")}: { help:`)
    expect(chat).toContain('createFolderTools({ config: deps.config, fs: deps.fs })')
  })

  it.skipIf(problem)('typechecks, builds and passes its generated tests, its four cases and the generated record-operation tests', async () => {
    const dir = join(await mkdtemp(join(tmpdir(), 'bah-reading-list-')), 'project')
    try {
      const { design, cases, rating } = await load()
      await writeProject(generateProject(design, { cases }), dir)
      await linkWorkspaceLibraries(dir)
      expect(await tsc(dir, ['--noEmit']), 'the stub typechecks as it is').toEqual({ code: 0, out: '' })
      await writeFile(join(dir, 'src/app/rating.ts'), rating)
      expect(await tsc(dir, ['--noEmit'])).toEqual({ code: 0, out: '' })
      expect(await tsc(dir, ['-p', 'tsconfig.build.json'])).toEqual({ code: 0, out: '' })
      const ran = await vitest(dir)
      expect(ran.code, ran.out).toBe(0)
      expect(ran.out).toContain('cases.test.ts  (4 tests)')
      expect(ran.out).toContain('record-ops.test.ts  (6 tests)')
      // plans and goals are reachable from the generated app: a chat test drives them, and the command line has their commands
      expect(ran.out).toContain('chat.test.ts  (5 tests)')
      expect(ran.out).toContain('cli.test.ts  (4 tests)')
    } finally {
      await rm(dirname(dir), { recursive: true, force: true })
    }
  })
})
