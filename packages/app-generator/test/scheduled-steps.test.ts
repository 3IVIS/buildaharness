// @vitest-environment node
// The `scheduled_steps` section (parts.recurrence, step_run, code_steps, model_steps, run_store, scheduled_runs): a neutral example, the
// checks of a greenhouse, generates a project that typechecks and passes its own tests with a scripted model; the validator and the exports
// refuse what they must; a design without the section comes out without these files.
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
const ALL = ['fetch_page', 'changed', 'web_search', 'notify', 'save_note', 'ask_model', 'write_message']
const greenhouse = (more: object = {}): Design => ({ ...documentDesign(), scheduled_steps: { noun: 'greenhouse check', steps: ALL, ...more } })
const build = (d: Design) => generateProject(d, { cases: documentCases() })
const refusal = (d: Design): string => {
  try {
    build(d)
  } catch (e) {
    return e instanceof GeneratorError ? e.issues.map((i) => `${i.path}: ${i.message}`).join('\n') : String(e)
  }
  return ''
}

describe('scheduled steps', () => {
  it.skipIf(problem)('writes a project that typechecks and passes its own tests', async () => {
    const dir = join(await mkdtemp(join(tmpdir(), 'bah-scheduled-steps-')), 'project')
    try {
      await writeProject(build(greenhouse()), dir)
      await linkWorkspaceLibraries(dir)
      expect(await tsc(dir, ['--noEmit'])).toEqual({ code: 0, out: '' })
      const ran = await vitest(dir)
      expect(ran.code, ran.out).toBe(0)
      expect(ran.out).toContain('scheduled-steps.test.ts  (3 tests)')
    } finally {
      await rm(dirname(dir), { recursive: true, force: true })
    }
  })

  it('writes the files only for a design with the section, and no test without a step it can run alone', () => {
    const paths = (d: Design): string[] => build(d).map((f) => f.path)
    const without = paths(documentDesign())
    expect(paths(greenhouse())).toEqual(expect.arrayContaining([...without, 'src/scheduled-steps.ts', 'test/scheduled-steps.test.ts']))
    expect(without.filter((p) => p.includes('scheduled-steps'))).toEqual([])
    expect(paths(greenhouse({ steps: ['fetch_page'] }))).not.toContain('test/scheduled-steps.test.ts')
  })

  it('refuses no step, an unknown one and a repeat, and exports', () => {
    expect(refusal(greenhouse({ steps: [] }))).toContain('scheduled_steps')
    expect(refusal(greenhouse({ steps: ['send_mail'] }))).toContain('scheduled_steps')
    expect(refusal(greenhouse({ steps: ['notify', 'notify'] }))).toContain('says a step twice')
    const result = validateDesign(greenhouse(), loadCatalogue(), { exportTo: ['langgraph'] })
    expect(JSON.stringify(result)).toContain('exports do not carry `scheduled_steps`')
  })
})
