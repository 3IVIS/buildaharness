// @vitest-environment node
// A design with mail decisions (send, organise, junk_move, restore): the validator's rules, the generated code, and the generated project's
// own tests (typecheck, build, and the cases on the in-memory mailbox of the test kit). Exports refuse: the mail parts are `missing` there.
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { GeneratorError, generateFromFile, loadCatalogue, generateProject, writeProject } from '../src/index.js'
import { REPO, libraryProblem, linkWorkspaceLibraries, tsc, vitest } from './support.js'
import type { Design } from './designs.js'

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 })

const FIXTURE = join(REPO, 'packages/app-generator/test/fixtures/mail-actions/mail-actions.app.json')
const problem = libraryProblem()
const design = async (): Promise<Design> => JSON.parse(await readFile(FIXTURE, 'utf8'))
const refusal = (d: Design): string => {
  try {
    generateProject(d, { cases: [{ name: 'x.json', text: '{}' }] })
  } catch (e) {
    return e instanceof GeneratorError ? e.issues.map((i) => `${i.path}: ${i.message}`).join('\n') : String(e)
  }
  return ''
}

describe('mail decisions', () => {
  it('generates the decisions from the shared parts, an action for each and a send switch that is off', async () => {
    const { files } = await generateFromFile(FIXTURE)
    const text = (path: string) => files.find((f) => f.path === path)!.content
    expect(text('src/decisions/mail.ts')).toContain('createMailDecisions(')
    expect(text('src/decisions/mail.ts')).toContain("send: config.sendMail === true")
    expect(text('src/decisions/mail.ts')).toContain("names: { send: 'send', organise: 'organise', junkMove: 'junk', restore: 'restore' }")
    expect(text('src/decisions/approvals.ts')).toContain('...mail.kinds,')
    expect(text('src/actions/send-mail.ts')).toContain('deps.mail.send(ctx,')
    expect(text('src/app.ts')).toContain('const mail = createAppMailDecisions(platform.mailbox, config)')
  })

  it('refuses what a mail decision cannot do, with the path', async () => {
    const on = await design()
    on.settings.sendMail.default = true
    expect(refusal(on)).toContain('decisions.send.send_setting: "sendMail" must not default to on')
    const noPort = await design()
    noPort.decisions.send.port = 'nope'
    expect(refusal(noPort)).toContain('decisions.send.port: "nope" is not a mailbox port')
    const stray = await design()
    stray.actions['send-mail'].flow.nodes[0].output_schema.properties.extra = { type: 'string' }
    expect(refusal(stray)).toContain('"extra" is not an input of a send decision')
    const noUndo = await design()
    delete noUndo.decisions.restore
    delete noUndo.actions['restore-mail']
    expect(refusal(noUndo)).toContain('this changes mail and nothing puts it back')
    const badOf = await design()
    badOf.decisions.restore.of = 'send'
    expect(refusal(badOf)).toContain('is not an organise or junk_move decision')
  })

  it('an export refuses: the mail parts are missing in every framework', async () => {
    const { validateDesign } = await import('@buildaharness/flow-spec/design')
    const result = validateDesign(await design(), loadCatalogue(), { exportTo: ['langgraph'] })
    expect(result.ok).toBe(false)
    expect(!result.ok && result.issues.some((i) => i.path === 'decisions.send.part')).toBe(true)
  })

  it.skipIf(problem)('writes a project that typechecks, builds and passes its own tests, with the cases', async () => {
    const { files } = await generateFromFile(FIXTURE)
    expect(files.filter((f) => f.path.startsWith('cases/'))).toHaveLength(4)
    const dir = join(await mkdtemp(join(tmpdir(), 'bah-mailact-')), 'project')
    try {
      await writeProject(files, dir)
      await linkWorkspaceLibraries(dir)
      expect(await tsc(dir, ['--noEmit'])).toEqual({ code: 0, out: '' })
      expect(await tsc(dir, ['-p', 'tsconfig.build.json'])).toEqual({ code: 0, out: '' })
      const ran = await vitest(dir)
      expect(ran.code, ran.out).toBe(0)
      expect(ran.out).toContain('cases.test.ts  (4 tests)')
    } finally {
      await rm(dirname(dir), { recursive: true, force: true })
    }
  })
})
