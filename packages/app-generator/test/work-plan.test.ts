// @vitest-environment node
// The `work_plan` section (parts.work_tree, link_graph, schedule, tree_exchange): a neutral example, the courses of a dinner, generates a
// project that typechecks and passes its own tests with a scripted model; the validator and the exports refuse what they must; a design
// without the section comes out without these files.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { validateDesign } from '@buildaharness/flow-spec/design'
import { GeneratorError, generateProject, loadCatalogue, writeProject } from '../src/index.js'
import { documentCases, documentDesign, type Design } from './designs.js'
import { libraryProblem, linkWorkspaceLibraries, tsc, vitest } from './support.js'

vi.setConfig({ testTimeout: 180_000, hookTimeout: 180_000 })

const problem = libraryProblem()
const DINNER = { noun: 'step', system: 'Propose changes to the dinner preparation. Use the ids shown.', reading: 'Is the message asking for a change, for a suggestion, or asking a question?' }
const dinner = (more: object = {}): Design => ({ ...documentDesign(), work_plan: { ...DINNER, ...more } })
const build = (d: Design) => generateProject(d, { cases: documentCases() })
const refusal = (d: Design): string => {
  try {
    build(d)
  } catch (e) {
    return e instanceof GeneratorError ? e.issues.map((i) => `${i.path}: ${i.message}`).join('\n') : String(e)
  }
  return ''
}

describe('work plan', () => {
  it.skipIf(problem)('writes a project that typechecks and passes its own tests', async () => {
    const dir = join(await mkdtemp(join(tmpdir(), 'bah-work-plan-')), 'project')
    try {
      await writeProject(build(dinner()), dir)
      await linkWorkspaceLibraries(dir)
      expect(await tsc(dir, ['--noEmit'])).toEqual({ code: 0, out: '' })
      const ran = await vitest(dir)
      expect(ran.code, ran.out).toBe(0)
      expect(ran.out).toContain('work-plan.test.ts  (4 tests)')
    } finally {
      await rm(dirname(dir), { recursive: true, force: true })
    }
  })

  it('writes the files only for a design with the section, and no dated test for another calendar', () => {
    const paths = (d: Design): string[] => build(d).map((f) => f.path)
    const without = paths(documentDesign())
    expect(paths(dinner())).toEqual(expect.arrayContaining([...without, 'src/work-plan.ts', 'test/work-plan.test.ts']))
    expect(without.filter((p) => p.includes('work-plan'))).toEqual([])
    expect(paths(dinner({ working_days: [6, 0] }))).not.toContain('test/work-plan.test.ts')
  })

  it('refuses no working day and a bad holiday, and exports', () => {
    expect(refusal(dinner({ working_days: [] }))).toContain('work_plan')
    expect(refusal(dinner({ holidays: ['soon'] }))).toContain('work_plan')
    const result = validateDesign(dinner(), loadCatalogue(), { exportTo: ['langgraph'] })
    expect(JSON.stringify(result)).toContain('exports do not carry `work_plan`')
  })
})
