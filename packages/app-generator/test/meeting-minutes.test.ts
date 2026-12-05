// @vitest-environment node
// The worked example for minutes of a meeting (examples/meeting-minutes), made by a newcomer who wrote no line by hand (newcomer test 4) and
// extended with what that test missed: the text is called `meeting` in every input (`texts.name`), a person can ask for a rewording and
// accept or decline it without the chat (`text_suggest`, `text_accept`, `text_reject`), one section can be listed and put back
// (`texts.versions: per_section`), and a case can seed a text with versions (`texts.seed_versions`).
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { validateDesign } from '@buildaharness/flow-spec/design'
import { generateProject, loadCatalogue, writeProject } from '../src/index.js'
import { REPO, libraryProblem, linkWorkspaceLibraries, tsc, vitest } from './support.js'

vi.setConfig({ testTimeout: 180_000, hookTimeout: 180_000 })

const EXAMPLE = join(REPO, 'packages/app-generator/examples/meeting-minutes')
const problem = libraryProblem()

const load = async () => ({
  design: JSON.parse(await readFile(join(EXAMPLE, 'design/meeting-minutes.app.json'), 'utf8')),
  cases: await Promise.all((await readdir(join(EXAMPLE, 'cases'))).filter((n) => n.endsWith('.json')).sort().map(async (name) => ({ name, text: await readFile(join(EXAMPLE, 'cases', name), 'utf8') }))),
})

/** The problems a design is refused with, one `path: message` a line; '' when it is accepted. */
const refusal = async (edit: (d: any) => void): Promise<string> => {
  const { design, cases } = await load()
  edit(design)
  try {
    generateProject(design, { cases })
  } catch (e) {
    return (e as Error & { issues?: { path: string; message: string }[] }).issues?.map((i) => `${i.path}: ${i.message}`).join('\n') ?? String(e)
  }
  return ''
}

describe('the meeting minutes example', () => {
  it('has no hand-written file, and every input names the text `meeting`', async () => {
    const { design, cases } = await load()
    const files = generateProject(design, { cases })
    expect(files.filter((f) => f.yours)).toEqual([])
    const text = (path: string): string => files.find((f) => f.path === path)!.content
    expect(text('src/actions/save.ts')).toContain('input.meeting')
    expect(text('src/actions/save.ts')).not.toContain('input.article')
    expect(text('src/actions/reword.ts')).toContain('deps.edits.suggest(input.meeting, input.instruction)')
    expect(text('src/actions/accept-edit.ts')).toContain('deps.texts.accept(input.meeting, input.suggestion)')
    expect(text('src/actions/section-undo.ts')).toContain('parseHeadings')
    expect(text('src/chat-hooks.ts')).toContain('input.meeting')
    expect(text('src/ask-and-apply.ts')).toContain('input.meeting')
    expect(text('src/ask-and-apply.ts')).toContain('meeting: article')
    expect(text('src/app.ts')).toContain('edits')
    expect(text('test/cases.test.ts')).toContain("saveVersion(id, 'Seeded')")
  })

  it('generates the same files twice', async () => {
    const { design, cases } = await load()
    expect(generateProject(design, { cases })).toEqual(generateProject(design, { cases }))
  })

  it('refuses the old input name, a per-section body without the option, a suggestion without a model call, a seed of versions without the option and an applied sentence without the name', async () => {
    expect(await refusal((d) => { d.custom_actions.save.input.properties.article = { type: 'string' } })).toContain('custom_actions.save.input.properties.article: "text_save" does not read "article"')
    expect(await refusal((d) => { delete d.custom_actions.save.input.properties.meeting })).toContain('"text_save" reads "meeting"')
    expect(await refusal((d) => delete d.texts.versions)).toContain('"text_section_undo" needs `texts.versions: per_section`')
    expect(await refusal((d) => delete d.ask_and_apply.system)).toContain('"text_suggest" asks the model')
    expect(await refusal((d) => delete d.ask_and_apply)).toContain('works on the suggestions of `ask_and_apply`')
    expect(await refusal((d) => (d.ask_and_apply.applied = 'Applied edit {id} to {article}.'))).toContain('must say `{id}` and `{meeting}`')
    const { design, cases } = await load()
    delete design.texts.seed_versions
    expect(() => generateProject(design, { cases })).toThrow(/seed_versions/)
  })

  it('is refused by an export: texts, custom actions and what they carry are the generated project\'s', async () => {
    const { design } = await load()
    const result = validateDesign(design, loadCatalogue(), { exportTo: ['langgraph'] })
    expect(result.ok).toBe(false)
    const paths = result.ok ? [] : result.issues.map((i) => i.path)
    for (const path of ['texts', 'claims', 'ask_and_apply', 'custom_actions.reword', 'custom_actions.section-undo']) expect(paths).toContain(path)
  })

  it.skipIf(problem)('typechecks, builds, and passes its generated tests and its 21 cases', async () => {
    const dir = join(await mkdtemp(join(tmpdir(), 'bah-meeting-minutes-')), 'project')
    try {
      const { design, cases } = await load()
      await writeProject(generateProject(design, { cases }), dir)
      await linkWorkspaceLibraries(dir)
      expect(await tsc(dir, ['--noEmit'])).toEqual({ code: 0, out: '' })
      expect(await tsc(dir, ['-p', 'tsconfig.build.json'])).toEqual({ code: 0, out: '' })
      const ran = await vitest(dir)
      expect(ran.code, ran.out).toBe(0)
      expect(ran.out).toContain('cases.test.ts  (21 tests)')
    } finally {
      await rm(dirname(dir), { recursive: true, force: true })
    }
  })
})
