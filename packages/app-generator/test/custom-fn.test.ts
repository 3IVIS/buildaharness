// @vitest-environment node
// A custom action's `fn`: the body is a function of an app module, `(input) => output`. The validator checks the reference, the generator calls
// the function from the action and writes a stub of the module, and exports accept it (the exporter carries the module).
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { validateDesign } from '@buildaharness/flow-spec/design'
import { generateProject, loadCatalogue, writeProject } from '../src/index.js'
import type { Design } from './designs.js'
import { libraryProblem, linkWorkspaceLibraries, tsc, vitest } from './support.js'

vi.setConfig({ testTimeout: 180_000, hookTimeout: 180_000 })
const problem = libraryProblem()

const base = (): Design => ({
  design_version: '0.1',
  identity: { id: 'fn-app', name: 'Fn app', version: '0.1.0', envPrefix: 'FNAPP' },
  settings: {},
  actions: {},
  custom_actions: {
    shout: {
      description: 'Upper-case a text.',
      fn: { module: 'words', export: 'shout' },
      effect: 'none',
      input: { type: 'object', properties: { text: { type: 'string' }, times: { type: 'integer' } }, required: ['text'] },
      output: { type: 'object', properties: { loud: { type: 'string' } }, required: ['loud'] },
    },
  },
  app_modules: { words: { path: 'src/app/words.ts', exports: ['shout'] } },
})

const issues = (d: Design, exportTo?: string[]): string => {
  const r = validateDesign(d, loadCatalogue(), exportTo ? ({ exportTo } as never) : undefined)
  return r.ok ? '' : r.issues.map((i) => `${i.path}: ${i.message}`).join('\n')
}

describe('custom_actions.<name>.fn', () => {
  it('is accepted, and by an export too', () => {
    expect(issues(base())).toBe('')
    expect(issues(base(), ['langgraph'])).toBe('')
  })

  it('refuses an unknown module, an undeclared export, a body beside it and an effect without it', () => {
    const d = base()
    d.custom_actions.shout.fn.module = 'ghost'
    expect(issues(d)).toContain('custom_actions.shout.fn.module: "ghost" is not in app_modules')
    const e = base()
    e.custom_actions.shout.fn.export = 'whisper'
    expect(issues(e)).toContain('custom_actions.shout.fn.export: "whisper" is not an export of "words" (shout)')
    const f = base()
    f.custom_actions.shout.body = 'text_undo'
    expect(issues(f)).toContain('`fn` and `body` both write the action')
    const g = base()
    delete g.custom_actions.shout.fn
    g.custom_actions.shout.effect = 'read'
    expect(issues(g)).toContain('custom_actions.shout.effect: `effect` describes the function of `fn`')
  })

  it('exports still refuse a stub with no fn, a generated body and a module no action calls', () => {
    const d = base()
    d.custom_actions.stub = { description: 'x', input: { type: 'object', properties: {} }, output: { type: 'object', properties: {} } }
    d.app_modules.unused = { path: 'src/app/unused.ts', exports: ['x'] }
    const text = issues(d, ['langgraph'])
    expect(text).toContain('custom_actions.stub: exports refuse a hand-written action with no `fn`')
    expect(text).toContain('app_modules.unused: exports refuse a hand-written module that no custom action calls')
    expect(text).not.toContain('app_modules.words')
  })
})

describe('custom_actions.<name>.fn: the generator', () => {
  it('calls the function from the action and writes a stub of the module for the person', () => {
    const files = generateProject(base())
    const text = (path: string): string => files.find((f) => f.path === path)!.content
    const action = text('src/actions/shout.ts')
    expect(action).toContain("import * as appModule from '../app/words.js'")
    expect(action).toContain('return await appModule.shout(input)')
    expect(action).not.toContain('YOURS TO WRITE')
    const stub = files.find((f) => f.path === 'src/app/words.ts')!
    expect(stub.yours).toBe(true)
    expect(stub.content).toContain('export function shout(_input: { text: string; times?: number }): { loud: string } | Promise<{ loud: string }>')
    expect(stub.content).toContain('shout is not written yet')
  })

  it.skipIf(problem)('a generated project typechecks with the stub and with the module written, and passes its tests', async () => {
    const dir = join(await mkdtemp(join(tmpdir(), 'bah-customfn-')), 'project')
    try {
      await writeProject(generateProject(base()), dir)
      await linkWorkspaceLibraries(dir)
      expect(await tsc(dir, ['--noEmit'])).toEqual({ code: 0, out: '' })
      await mkdir(join(dir, 'src/app'), { recursive: true })
      await writeFile(join(dir, 'src/app/words.ts'), "export function shout(input: { text: string; times?: number }): { loud: string } {\n  return { loud: input.text.toUpperCase() + '!'.repeat(input.times ?? 1) }\n}\n")
      expect(await tsc(dir, ['--noEmit'])).toEqual({ code: 0, out: '' })
      const ran = await vitest(dir)
      expect(ran.code, ran.out).toBe(0)
    } finally {
      await rm(dirname(dir), { recursive: true, force: true })
    }
  })
})
