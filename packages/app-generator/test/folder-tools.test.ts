// @vitest-environment node
// A tool with a `folder` is written by the generator: the ticket desk with its two read bodies expressed in the design has no hand-written
// line left (the one stage it names does nothing, and is generated as such), and passes the same 15 cases.
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { GeneratorError, generateProject, writeProject } from '../src/index.js'
import { REPO, libraryProblem, linkWorkspaceLibraries, tsc, vitest } from './support.js'

vi.setConfig({ testTimeout: 180_000, hookTimeout: 180_000 })

const EXAMPLE = join(REPO, 'packages/app-generator/examples/ticket-desk')
const problem = libraryProblem()

const load = async () => {
  const design = JSON.parse(await readFile(join(EXAMPLE, 'design/ticket-desk.app.json'), 'utf8'))
  design.tools.list_tickets.folder = { setting: 'ticketsFolder', operation: 'list', skip: ['closed'], empty: '(no tickets)' }
  design.tools.read_ticket.folder = { setting: 'ticketsFolder', operation: 'read', name_input: 'id', missing: 'There is no ticket {name}.', annotate: { judge: 'urgency', when: 'urgent', line: '[URGENT: {why}]' } }
  const cases = await Promise.all((await readdir(join(EXAMPLE, 'cases'))).filter((n) => n.endsWith('.json')).map(async (name) => ({ name, text: await readFile(join(EXAMPLE, 'cases', name), 'utf8') })))
  return { design, cases }
}

const refusal = (design: unknown, cases: { name: string; text: string }[]): string => {
  try {
    generateProject(design, { cases })
  } catch (e) {
    expect(e).toBeInstanceOf(GeneratorError)
    return (e as GeneratorError).issues.map((i) => `${i.path}: ${i.message}`).join('\n')
  }
  throw new Error('not refused')
}

describe('folder tools', () => {
  it('are written as src/folder-tools.ts, and the hooks have no body left for them', async () => {
    const { design, cases } = await load()
    const files = generateProject(design, { cases })
    const text = (path: string): string => files.find((f) => f.path === path)!.content
    expect(text('src/folder-tools.ts')).toContain("export function createFolderTools(deps: FolderToolDeps)")
    expect(text('src/folder-tools.ts')).toContain('createJudges({ llm: (await deps.model()).llm }).urgency(text)')
    expect(text('src/chat.ts')).toContain('...createFolderTools({ config: deps.config, fs: deps.fs, model: deps.model })')
    expect(text('src/chat-hooks.ts')).not.toContain('list_tickets')
    expect(text('src/chat-hooks.ts')).not.toContain('read_ticket')
  })

  it('are not written for a design that has none', async () => {
    const { design, cases } = await load()
    delete design.tools.list_tickets.folder
    delete design.tools.read_ticket.folder
    expect(generateProject(design, { cases }).some((f) => f.path === 'src/folder-tools.ts')).toBe(false)
  })

  it('are refused where they do not fit', async () => {
    const { design, cases } = await load()
    design.tools.read_ticket.folder.name_input = 'nope'
    design.tools.list_tickets.folder.setting = 'apiKey'
    design.tools.read_ticket.folder.annotate.when = 'why'
    const said = refusal(design, cases)
    expect(said).toContain('tools.read_ticket.folder.name_input')
    expect(said).toContain('tools.list_tickets.folder.setting')
    expect(said).toContain('tools.read_ticket.folder.annotate.when')
  })

  it.skipIf(problem)('typechecks, builds and passes the 15 cases with no hand-written file', async () => {
    const dir = join(await mkdtemp(join(tmpdir(), 'bah-folder-tools-')), 'project')
    try {
      const { design, cases } = await load()
      await writeProject(generateProject(design, { cases }), dir)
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
