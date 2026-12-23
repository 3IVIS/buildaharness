// @vitest-environment node
// The `changes` section (parts.chat_mode, ask_and_apply, operation_batch): a neutral example, a shelf of books, generates a project that
// typechecks and passes its own tests with a scripted model; the validator and the exports refuse what they must; a design without the
// section comes out without these files.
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
const SHELF = {
  noun: 'book',
  fields: { title: { type: 'string' }, pages: { type: 'number', optional: true }, lent: { type: 'boolean' } },
  operations: ['add', 'edit', 'remove'],
  system: 'Propose changes to the books on the shelf. Use the ids shown.',
  reading: 'Is the message asking for a change, for a suggestion, or asking a question?',
}
const shelf = (changes: object = {}): Design => ({ ...documentDesign(), changes: { ...SHELF, ...changes } })
const build = (d: Design) => generateProject(d, { cases: documentCases() })
const refusal = (d: Design): string => {
  try {
    build(d)
  } catch (e) {
    return e instanceof GeneratorError ? e.issues.map((i) => `${i.path}: ${i.message}`).join('\n') : String(e)
  }
  return ''
}

describe('changes', () => {
  it.skipIf(problem)('writes a project that typechecks and passes its own tests, for each first operation', async () => {
    for (const operations of [SHELF.operations, ['edit'], ['remove']]) {
      const dir = join(await mkdtemp(join(tmpdir(), 'bah-changes-')), 'project')
      try {
        await writeProject(build(shelf({ operations })), dir)
        await linkWorkspaceLibraries(dir)
        expect(await tsc(dir, ['--noEmit'])).toEqual({ code: 0, out: '' })
        const ran = await vitest(dir)
        expect(ran.code, ran.out).toBe(0)
        expect(ran.out).toContain('record-changes.test.ts  (5 tests)')
      } finally {
        await rm(dirname(dir), { recursive: true, force: true })
      }
    }
  })

  it('writes the two files only for a design with the section', () => {
    const paths = (d: Design): string[] => build(d).map((f) => f.path)
    const without = paths(documentDesign())
    expect(paths(shelf())).toEqual(expect.arrayContaining([...without, 'src/record-changes.ts', 'test/record-changes.test.ts']))
    expect(without.filter((p) => p.includes('record-changes'))).toEqual([])
  })

  it('refuses a record with no field or an id field, and exports', () => {
    expect(refusal(shelf({ fields: {} }))).toContain('changes.fields: a record needs at least one field')
    expect(refusal(shelf({ fields: { id: { type: 'string' } } }))).toContain('changes.fields.id')
    const result = validateDesign(shelf(), loadCatalogue(), { exportTo: ['langgraph'] })
    expect(JSON.stringify(result)).toContain('exports do not carry `changes`')
  })
})
