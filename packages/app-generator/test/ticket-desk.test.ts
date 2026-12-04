// @vitest-environment node
// The worked example of the guide (examples/ticket-desk): a support-ticket assistant whose close action is a held file move. Its design is
// one JSON file and its cases are JSON; the only hand-written file is the two tool bodies in chat-hooks.filled.txt. Everything else the
// first newcomer had to write or edit by hand (the held close with its approval and undo entry, the reply check with a correction, the
// record of applied actions, the model handed to the hooks, the classifier failure that holds the turn) is generated.
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { generateProject, writeProject } from '../src/index.js'
import { REPO, libraryProblem, linkWorkspaceLibraries, tsc, vitest } from './support.js'

vi.setConfig({ testTimeout: 180_000, hookTimeout: 180_000 })

const EXAMPLE = join(REPO, 'packages/app-generator/examples/ticket-desk')
const problem = libraryProblem()

const load = async () => ({
  design: JSON.parse(await readFile(join(EXAMPLE, 'design/ticket-desk.app.json'), 'utf8')),
  cases: await Promise.all((await readdir(join(EXAMPLE, 'cases'))).filter((n) => n.endsWith('.json')).map(async (name) => ({ name, text: await readFile(join(EXAMPLE, 'cases', name), 'utf8') }))),
  hooks: await readFile(join(EXAMPLE, 'chat-hooks.filled.txt'), 'utf8'),
})

describe('the ticket desk example', () => {
  it('needs one hand-written file of tool bodies: the held close, the reply check and the hold on an unknown risk come from the design', async () => {
    const { design, cases, hooks } = await load()
    const files = generateProject(design, { cases })
    expect(files.filter((f) => f.yours).map((f) => f.path)).toEqual(['src/chat-hooks.ts'])
    const text = (path: string): string => files.find((f) => f.path === path)!.content
    expect(text('src/chat-approvals.ts')).toContain('rename: trustedByConversation(')
    expect(text('src/chat.ts')).toContain('const turn = createChatTurn()')
    expect(text('src/chat.ts')).toContain('recordApplied(answer.text)')
    expect(text('src/turn.ts')).toContain("c.riskLevel === 'UNKNOWN'")
    expect(hooks.split('\n').length).toBeLessThan(50)
    expect(hooks).not.toContain('held:')
    expect(hooks).not.toContain('rename(')
  })

  it.skipIf(problem)('typechecks, builds, and passes its generated tests and its 15 cases, among them the close approved and declined, the false claim corrected once and the urgent flag the model was given', async () => {
    const dir = join(await mkdtemp(join(tmpdir(), 'bah-ticket-desk-')), 'project')
    try {
      const { design, cases, hooks } = await load()
      await writeProject(generateProject(design, { cases }), dir)
      await writeFile(join(dir, 'src/chat-hooks.ts'), hooks)
      await linkWorkspaceLibraries(dir)
      expect(await tsc(dir, ['--noEmit'])).toEqual({ code: 0, out: '' })
      expect(await tsc(dir, ['-p', 'tsconfig.build.json'])).toEqual({ code: 0, out: '' })
      const ran = await vitest(dir)
      expect(ran.code, ran.out).toBe(0)
      expect(ran.out).toContain('cases.test.ts  (15 tests)')
    } finally {
      await rm(dirname(dir), { recursive: true, force: true })
    }
  })
})
