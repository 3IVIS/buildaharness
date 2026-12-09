// @vitest-environment node
// The design's `record_ops` (operations on a stored record, each a function reference with declared arguments) and `app_modules` (the hand-written
// modules a reference may name): the validator refuses an unknown ref, a ref that is not an export of a described part or a declared module and
// shapes that do not fit; the generator writes a typed table and the methods over a record store; a generated project typechecks and runs them.
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { validateDesign } from '@buildaharness/flow-spec/design'
import { GeneratorError, generateProject, loadCatalogue, writeProject } from '../src/index.js'
import type { Design } from './designs.js'
import { REPO, libraryProblem, linkWorkspaceLibraries, tsc, vitest } from './support.js'

vi.setConfig({ testTimeout: 180_000, hookTimeout: 180_000 })

const problem = libraryProblem()
const WRITE_OPS = join(REPO, 'packages/aielia/design/write-ops.app.json')

const base = (): Design => ({
  design_version: '0.1',
  identity: { id: 'ops-app', name: 'Ops app', version: '0.1.0', envPrefix: 'OPSAPP' },
  settings: {},
  actions: {},
  custom_actions: { noop: { description: 'Does nothing yet.', input: { type: 'object', properties: {} }, output: { type: 'object', properties: {} } } },
  app_modules: { tidy: { path: 'src/app/tidy.ts', exports: ['tidyUp', 'makeCounter'] } },
  record_ops: {
    rename: {
      description: 'Rename the record.',
      fn: { part: 'parts.article_ops', export: 'declaredOp' },
      config: { kind: 'set_field', path: ['name'], arg: 0 },
      args: [{ name: 'name', type: 'string' }],
    },
    tag: {
      description: 'Tag an item.',
      fn: { part: 'parts.article_ops', export: 'declaredOp' },
      config: { kind: 'patch_item', list: ['items'], set: { tag: { arg: 1 } }, missing: 'No item {id}.' },
      args: [{ name: 'itemId', type: 'string' }, { name: 'tag', type: 'string', enum: ['a', 'b'] }],
    },
    tidy: { description: 'Tidy up, by hand.', fn: { module: 'tidy', export: 'tidyUp' }, args: [{ name: 'strength', type: 'number', optional: true }], result: 'number' },
    counter: { description: 'A counter made from a setting.', fn: { module: 'tidy', export: 'makeCounter' }, config: { start: 3 }, args: [{ name: 'by', type: 'number' }], result: 'number' },
  },
})

const issues = (d: Design): string => {
  const r = validateDesign(d, loadCatalogue())
  return r.ok ? '' : r.issues.map((i) => `${i.path}: ${i.message}`).join('\n')
}
const edit = (f: (d: Design) => void): string => {
  const d = base()
  f(d)
  return issues(d)
}

describe('record_ops: the validator', () => {
  it('accepts a design whose operations name a part export and a declared module export', () => {
    expect(issues(base())).toBe('')
  })

  it('refuses a ref to an unknown part, an export the part does not have, an unknown module, an undeclared export and a builder that is not an operation', () => {
    expect(edit((d) => (d.record_ops.rename.fn.part = 'parts.nope'))).toContain('record_ops.rename.fn.part: the part descriptions have no "parts.nope"')
    expect(edit((d) => (d.record_ops.rename.fn.export = 'nothing'))).toContain('record_ops.rename.fn.export: "nothing" is not an export of parts.article_ops')
    expect(edit((d) => (d.record_ops.tidy.fn.module = 'ghost'))).toContain('record_ops.tidy.fn.module: "ghost" is not in app_modules')
    expect(edit((d) => (d.record_ops.tidy.fn.export = 'sweep'))).toContain('record_ops.tidy.fn.export: "sweep" is not an export of "tidy" (tidyUp, makeCounter)')
    expect(edit((d) => (d.record_ops.rename.fn.export = 'createRecordOps'))).toContain('builds the methods or an outcome')
    expect(edit((d) => (d.record_ops.rename.fn = { part: 'parts.article_ops', module: 'tidy', export: 'x' }))).toContain('record_ops.rename.fn')
  })

  it('refuses a declared operation that does not fit its arguments', () => {
    expect(edit((d) => delete d.record_ops.rename.config)).toContain('record_ops.rename.config: `declaredOp` is built from a declared operation')
    expect(edit((d) => (d.record_ops.rename.config.kind = 'merge'))).toContain('record_ops.rename.config.kind: must be one of')
    expect(edit((d) => (d.record_ops.rename.config.arg = 4))).toContain('record_ops.rename.config.arg: argument 4 is not declared')
    expect(edit((d) => (d.record_ops.rename.config.path = []))).toContain('record_ops.rename.config.path')
    expect(edit((d) => (d.record_ops.rename.config.extra = 1))).toContain('record_ops.rename.config.extra: set_field does not read "extra"')
    expect(edit((d) => (d.record_ops.tag.config.set.tag = { arg: 5 }))).toContain('record_ops.tag.config.set.tag.arg: must be the position of a declared argument')
    expect(edit((d) => (d.record_ops.tag.config.set.tag = { nonsense: 1 }))).toContain('record_ops.tag.config.set.tag: must be one of')
    expect(edit((d) => (d.record_ops.tag.args[0].type = 'number'))).toContain('record_ops.tag.args[0].type: patch_item reads its first argument as text')
    expect(edit((d) => (d.record_ops.tag.args = []))).toContain('record_ops.tag.args: patch_item reads the id')
    expect(edit((d) => (d.record_ops.tag.result = 'string'))).toContain('record_ops.tag.result: patch_item saves and gives nothing')
    expect(edit((d) => (d.record_ops.tag.config.set = {}))).toContain('record_ops.tag.config.set: must name the fields to change')
    expect(edit((d) => (d.record_ops.rename.config = { kind: 'pick_index', list: ['x'], missing: 'No {index}.' }))).toContain('pick_index reads its first argument as a number')
    expect(edit((d) => (d.record_ops.rename.config = { kind: 'pick_index', list: ['x'] }))).toContain('record_ops.rename.config.missing: pick_index needs the text of the failure')
  })

  it('refuses bad argument lists and a config for a function that takes none', () => {
    expect(edit((d) => d.record_ops.tag.args.push({ name: 'tag', type: 'string' }))).toContain('record_ops.tag.args[2].name: "tag" is named twice')
    expect(edit((d) => (d.record_ops.tag.args[1] = { name: 'tag', type: 'number', enum: ['x'] }))).toContain('only a text argument can be one of a list')
    expect(edit((d) => (d.record_ops.tag.args[0].optional = true))).toContain('the first argument (the id or index) is needed')
    expect(edit((d) => (d.record_ops.tag.args[1].optional = true, d.record_ops.tag.args.push({ name: 'more', type: 'string' })))).toContain('an argument after an optional one must be optional too')
    expect(edit((d) => (d.record_ops.tag.args[1].type = 'bogus'))).toContain('record_ops.tag.args[1].type')
  })

  it('refuses a context factory that is not a module function and a result for a module function without args', () => {
    expect(edit((d) => (d.record_ops.rename.context = true))).toContain('record_ops.rename.context: only a function of an app module can be a factory of the context')
    expect(edit((d) => (d.record_ops.stamp = { description: 'Stamp.', fn: { module: 'tidy', export: 'tidyUp' }, result: 'number' }))).toContain('record_ops.stamp.result: a module function without `args` brings its own result type')
    expect(edit((d) => (d.record_ops.stamp = { description: 'Stamp.', fn: { module: 'tidy', export: 'tidyUp' }, context: true }))).toBe('')
  })

  it('refuses a module path that leaves the project, a duplicate path, a bad export name and an operation named like an action', () => {
    expect(edit((d) => (d.app_modules.tidy.path = '../tidy.ts'))).toContain('app_modules.tidy.path')
    expect(edit((d) => (d.app_modules.tidy.path = 'src/tidy.js'))).toContain('app_modules.tidy.path')
    expect(edit((d) => (d.app_modules.other = { path: 'src/app/tidy.ts', exports: ['x'] }))).toContain('is also the path of "tidy"')
    expect(edit((d) => (d.app_modules.tidy.exports = ['not a name']))).toContain('app_modules.tidy.exports')
  })

  it('exports refuse a hand-written module and a function of one', () => {
    const r = validateDesign(base(), loadCatalogue(), { exportTo: ['langgraph'] } as never)
    const text = r.ok ? '' : r.issues.map((i) => `${i.path}: ${i.message}`).join('\n')
    expect(text).toContain('app_modules.tidy: exports refuse a hand-written module')
    expect(text).toContain('record_ops.tidy.fn: exports refuse a function of a hand-written module')
  })
})

describe('record_ops: the generator', () => {
  it('writes a typed table of the operations, importing each function once, and exports it from the index', () => {
    const files = generateProject(base())
    const text = (path: string): string => files.find((f) => f.path === path)!.content
    const ops = text('src/record-ops.ts')
    expect(ops).toContain("import { createRecordOps, declaredOp, type DeclaredRecordOp, type OpOutcome, type RecordOpsPort } from '@buildaharness/runtime'")
    expect(ops).toContain("import { makeCounter, tidyUp } from './app/tidy.js'")
    expect(ops).toContain("rename: declaredOp<B, [name: string], undefined>({\"kind\":\"set_field\",\"path\":[\"name\"],\"arg\":0} as DeclaredRecordOp, context),")
    expect(ops).toContain("tag: declaredOp<B, [itemId: string, tag: 'a' | 'b'], undefined>(")
    expect(ops).toContain('tidy: tidyUp as (record: B, ...args: [strength?: number]) => OpOutcome<B, number> | Promise<OpOutcome<B, number>>,')
    expect(ops).toContain('counter: makeCounter({"start":3}) as (record: B, ...args: [by: number]) => OpOutcome<B, number> | Promise<OpOutcome<B, number>>,')
    expect(ops).toContain('export function createAppRecordOps<B>(port: RecordOpsPort<B>')
    expect(text('src/index.ts')).toContain("export { createAppRecordOps, recordOpsTable, type RecordOpsContext } from './record-ops.js'")
  })

  it('puts a module function without args in the table typed by the function itself, built from the context when it says so', () => {
    const d = base()
    d.record_ops.stamp = { description: 'Stamp.', fn: { module: 'tidy', export: 'makeCounter' }, config: { start: 1 }, context: true }
    d.record_ops.plain = { description: 'Plain.', fn: { module: 'tidy', export: 'tidyUp' } }
    const ops = generateProject(d).find((f) => f.path === 'src/record-ops.ts')!.content
    expect(ops).toContain('moduleOp,')
    expect(ops).toContain('stamp: moduleOp<B>()(makeCounter({"start":1}, context)),')
    expect(ops).toContain('plain: moduleOp<B>()(tidyUp),')
  })

  it('writes nothing for a design without the section, and is repeatable', () => {
    const d = base()
    delete d.record_ops
    delete d.app_modules
    expect(generateProject(d).map((f) => f.path)).not.toContain('src/record-ops.ts')
    expect(generateProject(d).map((f) => f.path)).not.toContain('src/record-ops.ts')
    expect(generateProject(base())).toEqual(generateProject(base()))
  })

  it('refuses two modules that export one name', () => {
    const d = base()
    d.app_modules.more = { path: 'src/app/more.ts', exports: ['tidyUp'] }
    d.record_ops.other = { description: 'x', fn: { module: 'more', export: 'tidyUp' } }
    expect(() => generateProject(d)).toThrow(GeneratorError)
  })

  it('writes the same file the Aielia package carries, from its design', async () => {
    const design = JSON.parse(await readFile(WRITE_OPS, 'utf8'))
    const generated = generateProject(design).find((f) => f.path === 'src/record-ops.ts')!.content
    const committed = await readFile(join(REPO, 'packages/aielia/src/writer/_article-ops-generated.ts'), 'utf8')
    expect(committed.endsWith(generated.replace(/^(\/\/ .*\n)+/, '').replaceAll("'./writer/", "'./"))).toBe(true)
  })

  it.skipIf(problem)('a generated project typechecks and runs the operations over a store', async () => {
    const dir = join(await mkdtemp(join(tmpdir(), 'bah-recordops-')), 'project')
    try {
      await writeProject(generateProject(base()), dir)
      await linkWorkspaceLibraries(dir)
      await mkdir(join(dir, 'src/app'), { recursive: true })
      await writeFile(join(dir, 'src/app/tidy.ts'), "import { gives, saves, type OpOutcome } from '@buildaharness/runtime'\nexport const tidyUp = <B extends { name: string }>(r: B, strength?: number): OpOutcome<B, number> => saves({ ...r, name: r.name.trim() }, strength ?? 1)\nexport const makeCounter = (c: { start: number }) => <B>(_r: B, by: number): OpOutcome<B, number> => gives(c.start + by) as never\n")
      await writeFile(
        join(dir, 'test/record-ops.test.ts'),
        [
          "import { describe, expect, it } from 'vitest'",
          "import { createAppRecordOps } from '../src/index.js'",
          "type R = { name: string; items: { id: string; tag?: string }[] }",
          "describe('record ops', () => {",
          "  it('loads, computes, saves and gives', async () => {",
          "    let stored: R = { name: '  x ', items: [{ id: 'i1' }] }",
          "    const ops = createAppRecordOps<R>({ get: async () => stored, save: async (_id, r) => void (stored = r) })",
          "    await ops.rename('r1', 'renamed')",
          "    expect(stored.name).toBe('renamed')",
          "    await ops.tag('r1', 'i1', 'b')",
          "    expect(stored.items[0]!.tag).toBe('b')",
          "    await expect(ops.tag('r1', 'zz', 'a')).rejects.toThrow('No item zz.')",
          "    expect(await ops.tidy('r1')).toBe(1)",
          "    expect(await ops.counter('r1', 4)).toBe(7)",
          "  })",
          "})",
          '',
        ].join('\n'),
      )
      expect(await tsc(dir, ['--noEmit'])).toEqual({ code: 0, out: '' })
      expect(await tsc(dir, ['-p', 'tsconfig.build.json'])).toEqual({ code: 0, out: '' })
      const ran = await vitest(dir)
      expect(ran.code, ran.out).toBe(0)
      expect(ran.out).toContain('test/record-ops.test.ts')
    } finally {
      await rm(dirname(dir), { recursive: true, force: true })
    }
  })
})
