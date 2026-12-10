// @vitest-environment node
// A custom action with `fn` (a function of an app module) is exported as one code step: the flow, the copied module, the steps file that
// imports it, and the refusals that remain. Run in-process the way the cases drive the other steps; the frameworks run it in
// adapter/tests/test_export_app_design_custom.py.
import { createExecutionContext, FlowRuntime } from '@buildaharness/runtime'
import { createNodeHost, createRegistry } from '@buildaharness/nodes'
import { validateDesignShape } from '@buildaharness/flow-spec/design'
import { describe, expect, it } from 'vitest'
import { ExportError } from '../src/index.js'
import { planSteps } from '../src/plan.js'
import { createSteps } from '../src/lib/steps-lib.js'
import { exportDesign } from './designs.js'

/** The module of the app, as the export copies it (the Python test runs this very source, bundled). */
export const WORDS = `export function shout(input) {
  return { loud: input.text.toUpperCase() + '!'.repeat(input.times ?? 1) }
}
export async function count(input) {
  return { n: input.text.length }
}
`

export const design = (effect: string | null = 'none'): any => ({
  design_version: '0.1',
  identity: { id: 'words-app', name: 'Words app', version: '0.1.0', envPrefix: 'WORDS' },
  settings: {},
  actions: {},
  custom_actions: {
    shout: {
      description: 'Upper-case a text.',
      fn: { module: 'words', export: 'shout' },
      ...(effect ? { effect } : {}),
      input: { type: 'object', properties: { text: { type: 'string' }, times: { type: 'integer' } }, required: ['text'] },
      output: { type: 'object', properties: { loud: { type: 'string' } }, required: ['loud'] },
    },
    'count-letters': {
      description: 'Count the letters.',
      fn: { module: 'words', export: 'count' },
      effect: 'read',
      input: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
      output: { type: 'object', properties: { n: { type: 'number' } }, required: ['n'] },
    },
  },
  app_modules: { words: { path: 'src/app/words.ts', exports: ['shout', 'count'] } },
})
const modules = { 'src/app/words.ts': WORDS }

describe('custom actions with fn', () => {
  for (const runtime of ['langgraph', 'crewai', 'microsoft_agent_framework', 'mastra'] as const) {
    it(`exports to ${runtime}: one flow per action, the module copied, the step imported`, () => {
      const r = exportDesign(design(), { runtime, modules })
      expect(r.flows.map((f) => f.name)).toEqual(['shout', 'count_letters'])
      expect(r.files.find((f) => f.path === 'host/modules/src/app/words.ts')!.content).toBe(WORDS)
      const steps = r.files.find((f) => f.path === 'host/steps.ts')!.content
      expect(steps).toContain("import * as app0 from './modules/src/app/words.js'")
      expect(steps).toContain('"shout": app0.shout as CustomFunction,')
      expect(steps).toContain('createSteps(STEPS, functions)')
      const manifest = JSON.parse(r.files.find((f) => f.path === 'manifest.json')!.content) as { nodes: { id: string; kind: string }[] }
      expect(manifest.nodes.find((n) => n.id === 'words-app.custom.shout')?.kind).toBe('code')
      expect(r.files.find((f) => f.path === `${runtime}/shout.${runtime === 'mastra' ? 'mjs' : 'py'}`)).toBeDefined()
    })
  }

  it('lowers an action to input, the step and output, reading the input from the state', () => {
    const r = exportDesign(design(), { runtime: 'langgraph', modules })
    const flow = JSON.parse(r.files.find((f) => f.path === 'flows/shout.flow.json')!.content)
    expect(flow.nodes.map((n: { id: string; type: string }) => `${n.id}:${n.type}`)).toEqual(['start:input', 'run:registered_node', 'done:output'])
    expect(flow.nodes[1]).toMatchObject({ node_id: 'words-app.custom.shout', input_map: { text: '$.state.text', times: '$.state.times' }, output_map: { loud: 'loud' } })
  })

  it('runs the flow over the step with the module function', async () => {
    const r = exportDesign(design(), { runtime: 'langgraph', modules })
    const shaped = validateDesignShape(design())
    if (!shaped.ok) throw new Error('invalid')
    const { steps } = planSteps(shaped.design)
    const mod = await import(`data:text/javascript,${encodeURIComponent(WORDS)}`)
    const nodes = createNodeHost(createRegistry(createSteps(steps, { shout: mod.shout, 'count-letters': mod.count })), { ports: {}, approve: async () => true })
    const run = async (name: string, input: object): Promise<Record<string, unknown>> => {
      const spec = JSON.parse(r.files.find((f) => f.path === `flows/${name}.flow.json`)!.content)
      return (await new FlowRuntime().execute(spec, input as Record<string, unknown>, createExecutionContext({ llmClient: {} as never, nodes: nodes as never }))).toJSON() as Record<string, unknown>
    }
    expect((await run('shout', { text: 'hi', times: 2 })).loud).toBe('HI!!')
    expect((await run('count_letters', { text: 'abcd' })).n).toBe(4)
  })

  it('holds a function with no declared effect for approval: it is irreversible by default', () => {
    const r = exportDesign(design(null), { runtime: 'langgraph', modules })
    const manifest = JSON.parse(r.files.find((f) => f.path === 'manifest.json')!.content) as { nodes: { id: string; approval?: string; effects?: { level: string } }[] }
    const node = manifest.nodes.find((n) => n.id === 'words-app.custom.shout')!
    expect(node.approval).toBe('required')
    expect(node.effects?.level).toBe('irreversible')
  })

  it('leaves out a custom action with --only, and its step with it', () => {
    const r = exportDesign(design(), { runtime: 'langgraph', modules, only: ['count-letters'] })
    expect(r.flows.map((f) => f.name)).toEqual(['count_letters'])
    expect(r.leftOut).toEqual(['shout'])
    expect(r.files.find((f) => f.path === 'host/steps.ts')!.content).not.toContain('"shout"')
  })

  it('is the same bytes twice', () => {
    expect(exportDesign(design(), { runtime: 'crewai', modules }).files).toEqual(exportDesign(design(), { runtime: 'crewai', modules }).files)
  })

  it('refuses a module whose source is not given, naming the path', () => {
    try {
      exportDesign(design(), { runtime: 'langgraph' })
      throw new Error('not refused')
    } catch (e) {
      expect(e).toBeInstanceOf(ExportError)
      expect((e as ExportError).issues.map((i) => i.path)).toEqual(['custom_actions.shout.fn.module'])
      expect((e as ExportError).issues[0]!.message).toContain('the source of src/app/words.ts is not given')
    }
  })

  it('still refuses a stub without fn and a module no action calls', () => {
    const d = design()
    d.custom_actions.stub = { description: 'x', input: { type: 'object', properties: {} }, output: { type: 'object', properties: {} } }
    d.app_modules.idle = { path: 'src/app/idle.ts', exports: ['x'] }
    try {
      exportDesign(d, { runtime: 'langgraph', modules })
      throw new Error('not refused')
    } catch (e) {
      const text = (e as ExportError).issues.map((i) => `${i.path}: ${i.message}`).join('\n')
      expect(text).toContain('custom_actions.stub: exports refuse a hand-written action with no `fn`')
      expect(text).toContain('app_modules.idle: exports refuse a hand-written module that no custom action calls')
    }
  })
})
