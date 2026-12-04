// @vitest-environment node
// The `judges` section: each fixed question to a model (prompt, answer shape, fail-safe verdict, the turn stage that calls it) becomes a
// `defineJudge` definition in src/judges.ts. The generated project typechecks, builds and passes its own tests; the validator refuses what a
// judge cannot be, with the design path; exports refuse the section; a design without it comes out as it did.
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { validateDesign } from '@buildaharness/flow-spec/design'
import { GeneratorError, generateFromFile, generateProject, loadCatalogue, writeProject, type GeneratedFile } from '../src/index.js'
import { documentCases, documentDesign, type Design } from './designs.js'
import { REPO, libraryProblem, linkWorkspaceLibraries, tsc, vitest } from './support.js'

vi.setConfig({ testTimeout: 180_000, hookTimeout: 180_000 })

const FIXTURE = join(REPO, 'packages/app-generator/test/fixtures/judges/judges-demo.app.json')
const problem = libraryProblem()
const load = async (): Promise<Design> => JSON.parse(await readFile(FIXTURE, 'utf8'))
const generated = async (): Promise<GeneratedFile[]> => (await generateFromFile(FIXTURE)).files
const text = (files: GeneratedFile[], path: string): string => files.find((f) => f.path === path)!.content
const refusal = (d: Design): string => {
  try {
    generateProject(d, { cases: [] })
  } catch (e) {
    return e instanceof GeneratorError ? e.issues.map((i) => `${i.path}: ${i.message}`).join('\n') : String(e)
  }
  return ''
}

describe('judges', () => {
  it('writes each judge as a definition over the shared part, with its prompt, shape, fail-safe and the stages that call it', async () => {
    const files = await generated()
    const judges = text(files, 'src/judges.ts')
    expect(judges).toContain('export const isInstructionJudge = defineJudge<string, IsInstructionVerdict>({')
    expect(judges).toContain('export const toneOfJudge = defineJudge<object, ToneOfVerdict>({')
    expect(judges).toContain('UNTRUSTED_CONTENT_PROMPT')
    expect(judges).toContain('input: (input) => wrapUntrusted(input),')
    expect(judges).toContain('unusable: { failClosed: () => IS_INSTRUCTION_FAIL_SAFE }')
    expect(judges).toContain('unusable: { failOpen: () => TONE_OF_FAIL_SAFE }')
    expect(judges).toContain("isInstruction: [{\"turn\":\"chat\",\"stage\":\"screen\"}]")
    expect(files.map((f) => f.path)).toContain('test/judges.test.ts')
    expect(files.map((f) => f.path)).toContain('src/model.ts')
  })

  it('writes the same bytes for the same design', async () => {
    expect(await generated()).toEqual(await generated())
  })

  it.skipIf(problem)('writes a project that typechecks, builds and passes its own tests', async () => {
    const dir = join(await mkdtemp(join(tmpdir(), 'bah-judges-')), 'project')
    try {
      await writeProject(await generated(), dir)
      await linkWorkspaceLibraries(dir)
      expect(await tsc(dir, ['--noEmit'])).toEqual({ code: 0, out: '' })
      expect(await tsc(dir, ['-p', 'tsconfig.build.json'])).toEqual({ code: 0, out: '' })
      const ran = await vitest(dir)
      expect(ran.code, ran.out).toBe(0)
      expect(ran.out).toContain('judges.test.ts  (7 tests)')
    } finally {
      await rm(dirname(dir), { recursive: true, force: true })
    }
  })

  it('refuses what a judge cannot be, with the design path', async () => {
    const marker = await load()
    marker.judges.toneOf.marker = 'not in the prompt'
    expect(refusal(marker)).toContain('judges.toneOf.marker: is not in `system`')
    const fail = await load()
    fail.judges.toneOf.fail_safe.verdict = { tone: 'angry' }
    expect(refusal(fail)).toContain('judges.toneOf.fail_safe.verdict.tone: must be a string of calm, upset, neutral')
    const missing = await load()
    delete missing.judges.toneOf.fail_safe.verdict
    expect(refusal(missing)).toContain('judges.toneOf.fail_safe.verdict: is needed')
    const field = await load()
    field.judges.isInstruction.verdict.field = 'ghost'
    expect(refusal(field)).toContain('judges.isInstruction.verdict.field: "ghost" is not a field of the answer')
    const kind = await load()
    kind.judges.isInstruction.fail_safe.verdict = 'yes'
    expect(refusal(kind)).toContain('judges.isInstruction.fail_safe.verdict: must be a boolean')
    const skip = await load()
    skip.judges.toneOf.skip = { when: 'blank', verdict: { tone: 'neutral' } }
    expect(refusal(skip)).toContain('judges.toneOf.skip: is for an empty text: it needs `input: text`')
    const wrap = await load()
    wrap.judges.toneOf.untrusted_input = true
    expect(refusal(wrap)).toContain('judges.toneOf.untrusted_input: wraps a text: it needs `input: text`')
    const turn = await load()
    turn.judges.toneOf.used_by = [{ turn: 'ghost', stage: 'tone' }]
    expect(refusal(turn)).toContain('judges.toneOf.used_by[0].turn: "ghost" is not in turn')
    const stage = await load()
    stage.judges.toneOf.used_by = [{ turn: 'chat', stage: 'ghost' }]
    expect(refusal(stage)).toContain('judges.toneOf.used_by[0].stage: "ghost" is not a stage of turn "chat"')
    const builtin = await load()
    builtin.turn.chat.stages[1] = { id: 'tone', use: 'memory' }
    expect(refusal(builtin)).toContain('judges.toneOf.used_by[0].stage: "tone" is a built-in stage (memory)')
    const noModel = await load()
    delete noModel.model
    expect(refusal(noModel)).toContain('a judge calls a model')
  })

  it('exports refuse judges', async () => {
    const result = validateDesign(await load(), loadCatalogue(), { exportTo: ['langgraph'] } as never)
    expect(result.ok).toBe(false)
    expect(JSON.stringify(result)).toContain('exports do not carry `judges`')
  })

  it('a design without judges has no trace of them', () => {
    const files = generateProject(documentDesign(), { cases: documentCases() })
    for (const f of files) expect(f.path).not.toMatch(/^(src|test)\/judges\.(test\.)?ts$/)
  })
})
