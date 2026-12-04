// @vitest-environment node
// The worked example for a Write-style app (examples/note-editor): articles with sections, comments, saved versions and claims, and a model that
// proposes edits a yes applies. Everything the first newcomer wrote by hand for it (eight action bodies, the tool bodies, the held call and its
// answer, the claim check, the texts wired into the app, ids for cases) is generated from the design: no hand-written file is left.
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { validateDesign } from '@buildaharness/flow-spec/design'
import { generateProject, loadCatalogue, writeProject } from '../src/index.js'
import { REPO, libraryProblem, linkWorkspaceLibraries, tsc, vitest } from './support.js'

vi.setConfig({ testTimeout: 180_000, hookTimeout: 180_000 })

const EXAMPLE = join(REPO, 'packages/app-generator/examples/note-editor')
const problem = libraryProblem()

const load = async () => ({
  design: JSON.parse(await readFile(join(EXAMPLE, 'design/note-editor.app.json'), 'utf8')),
  cases: await Promise.all((await readdir(join(EXAMPLE, 'cases'))).filter((n) => n.endsWith('.json')).sort().map(async (name) => ({ name, text: await readFile(join(EXAMPLE, 'cases', name), 'utf8') }))),
})

describe('the note editor example', () => {
  it('has no hand-written file: the actions, tool bodies, held call, claim check and texts wiring come from the design', async () => {
    const { design, cases } = await load()
    const files = generateProject(design, { cases })
    expect(files.filter((f) => f.yours)).toEqual([])
    const text = (path: string): string => files.find((f) => f.path === path)!.content
    expect(text('src/actions/new-article.ts')).toContain('deps.texts.create(')
    expect(text('src/actions/check.ts')).toContain('deps.claims.check(')
    expect(text('src/chat-hooks.ts')).toContain('createEditHeld({ texts: deps.texts })')
    expect(text('src/chat-hooks.ts')).not.toContain('YOURS TO WRITE')
    expect(text('src/app.ts')).toContain('const texts = createTexts(')
    expect(text('src/app.ts')).toContain('createClaims(')
    expect(text('src/judges.ts')).not.toContain('"claims"')
    expect(files.map((f) => f.path)).toEqual(expect.arrayContaining(['src/claims.ts', 'src/ask-and-apply.ts', 'test/claims.test.ts', 'test/ask-and-apply.test.ts']))
  })

  it('generates the same files twice', async () => {
    const { design, cases } = await load()
    expect(generateProject(design, { cases })).toEqual(generateProject(design, { cases }))
  })

  it('refuses a body that does not fit what it reads, a claims section without its judge and an ask_and_apply on a tool that is not held', async () => {
    const { design, cases } = await load()
    const bad = (edit: (d: any) => void): string => {
      const d = JSON.parse(JSON.stringify(design))
      edit(d)
      try {
        generateProject(d, { cases })
      } catch (e) {
        return (e as Error & { issues?: { path: string; message: string }[] }).issues?.map((i) => `${i.path}: ${i.message}`).join('\n') ?? String(e)
      }
      return ''
    }
    expect(bad((d) => delete d.custom_actions.save.input.properties.markdown)).toContain('custom_actions.save.input.properties')
    expect(bad((d) => (d.claims.judge = 'nope'))).toContain('claims.judge')
    expect(bad((d) => delete d.tools.propose_edit.stage)).toContain('ask_and_apply.tool')
    expect(bad((d) => delete d.claims)).toContain('judges.claimCheck.used_by')
  })

  it('is refused by an export, section by section: claims, ask_and_apply and the generated bodies are the generated project\'s', async () => {
    const { design } = await load()
    const result = validateDesign(design, loadCatalogue(), { exportTo: ['langgraph'] })
    expect(result.ok).toBe(false)
    const paths = result.ok ? [] : result.issues.map((i) => i.path)
    for (const path of ['claims', 'ask_and_apply', 'texts', 'custom_actions.save']) expect(paths).toContain(path)
  })

  it.skipIf(problem)('typechecks, builds, and passes its generated tests and its 24 cases, among them a seeded article, a step that must fail and claims left unchecked', async () => {
    const dir = join(await mkdtemp(join(tmpdir(), 'bah-note-editor-')), 'project')
    try {
      const { design, cases } = await load()
      await writeProject(generateProject(design, { cases }), dir)
      await linkWorkspaceLibraries(dir)
      expect(await tsc(dir, ['--noEmit'])).toEqual({ code: 0, out: '' })
      expect(await tsc(dir, ['-p', 'tsconfig.build.json'])).toEqual({ code: 0, out: '' })
      const ran = await vitest(dir)
      expect(ran.code, ran.out).toBe(0)
      expect(ran.out).toContain('cases.test.ts  (24 tests)')
      expect(ran.out).toContain('claims.test.ts')
      expect(ran.out).toContain('ask-and-apply.test.ts')
    } finally {
      await rm(dirname(dir), { recursive: true, force: true })
    }
  })
})
