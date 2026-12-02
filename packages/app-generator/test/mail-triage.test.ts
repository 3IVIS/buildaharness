// @vitest-environment node
// A design that judges a mailbox (the read-only triage proof): the validator's rules for a mailbox as a judgement source, the generated
// code, and the generated project's own tests (typecheck, build, and the three cases on the in-memory mailbox of the test kit).
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { GeneratorError, generateFromFile, generateProject, writeProject } from '../src/index.js'
import { REPO, libraryProblem, linkWorkspaceLibraries, tsc, vitest } from './support.js'
import { documentDesign, type Design } from './designs.js'

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 })

const FIXTURE = join(REPO, 'packages/app-generator/test/fixtures/mail-triage/mail-triage.app.json')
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

describe('a judgement over a mailbox', () => {
  it('generates a judgement that reads threads, an action that lists its own items and a platform that brings the mailbox', async () => {
    const { files } = await generateFromFile(FIXTURE)
    const text = (path: string) => files.find((f) => f.path === path)!.content
    expect(text('src/judgements/triage.ts')).toContain('export function triage(items: MailThreadItems): JudgeSpec<Thread, TriageEntry, TriageRecord>')
    expect(text('src/judgements/triage.ts')).toContain('...mailJudgeParts(items),')
    expect(text('src/judgements/triage.ts')).not.toContain('documentJudgeParts')
    const action = text('src/actions/catch-up.ts')
    expect(action).toContain('await judgeBatchFrom(mailbox, triage(mailbox), {')
    expect(action).toContain('inboxMailbox: () => MailThreadItems')
    expect(action).not.toContain('listDocuments')
    expect(text('src/ports.ts')).toContain('mailbox?: MailboxHost')
    expect(text('src/app.ts')).toContain("inboxMailbox: () => connectMailbox(platform.mailbox, 'inbox', config.mayReadMail === true)")
    expect(text('src/mailboxes.ts')).toContain('export function connectMailbox(')
  })

  it('refuses what a mailbox judgement cannot do, with the path', async () => {
    const wired = await design()
    ;(wired.actions['catch-up'].flow.nodes[1] as any).input_map.items = '$.state.written'
    expect(refusal(wired)).toContain("actions.catch-up.flow.nodes[1].input_map.items: \"items\" comes from the design")
    const unknown = await design()
    unknown.judgements.triage.source.port = 'nope'
    expect(refusal(unknown)).toContain('judgements.triage.source.port: "nope" is not a folder port or a mailbox port')
    const decided = await design()
    const move = documentDesign().decisions.move
    decided.decisions = { sort: { ...move, plan: { ...move.plan, records: 'triage', where: { field: 'needsReply', equals: true } } } } as never
    expect(refusal(decided)).toContain('these answers are about mail, and a move decision moves files')
  })

  it.skipIf(problem)('writes a project that typechecks, builds and passes its own tests, with the three cases', async () => {
    const { files } = await generateFromFile(FIXTURE)
    expect(files.filter((f) => f.path.startsWith('cases/'))).toHaveLength(3)
    const dir = join(await mkdtemp(join(tmpdir(), 'bah-mail-')), 'project')
    try {
      await writeProject(files, dir)
      await linkWorkspaceLibraries(dir)
      expect(await tsc(dir, ['--noEmit'])).toEqual({ code: 0, out: '' })
      expect(await tsc(dir, ['-p', 'tsconfig.build.json'])).toEqual({ code: 0, out: '' })
      const ran = await vitest(dir)
      expect(ran.code, ran.out).toBe(0)
      expect(ran.out).toContain('cases.test.ts  (3 tests)')
    } finally {
      await rm(dirname(dir), { recursive: true, force: true })
    }
  })
})
