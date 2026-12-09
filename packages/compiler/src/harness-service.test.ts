// @vitest-environment node
// Compiler mode harnessNodes: 'service' (Python targets): the harness canvas nodes call the node service instead of running
// in-process harness code. The default ('local') is covered by the existing golden tests, which must stay unchanged.
// Regenerate the service goldens with UPDATE_GOLDEN=1 (then review the diff by hand).
import { describe, it, expect } from 'vitest'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compileLangGraph } from './langgraph'
import { compileCrewAI } from './crewai'
import { compileMaf } from './maf'
import { compileSpec, generateCode } from './compile'
import { forService, serviceActionGate, serviceBody, unservedFeatures } from './harness-service'
import type { RawSpec } from './types'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../..')
const GOLDEN = join(ROOT, 'packages/compiler/fixtures/golden')
const update = !!process.env['UPDATE_GOLDEN']

function expectGolden(path: string, text: string): void {
  if (update) {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, text)
  }
  expect(existsSync(path), `${path} is missing: run with UPDATE_GOLDEN=1`).toBe(true)
  expect(text).toBe(readFileSync(path, 'utf8'))
}

// ─── The 116 Python-captured canvas-node cases, in service mode ──────────────

interface Case { name: string; type: string; kind: 'node' | 'action_gate'; config: Record<string, unknown>; appends: boolean; model: string }
const cases = (JSON.parse(readFileSync(join(ROOT, 'packages/harness/fixtures/canvas-nodes/canvas-nodes.json'), 'utf8')) as { cases: Case[] }).cases
const RUN = "state.get('_harness_run', '')"

/** The service-mode text of a case: the function body of a node, or the gate for the action_gate cases. */
export const serviceCode = (c: Case): string =>
  c.kind === 'node'
    ? serviceBody({ id: 'n1', type: c.type, harness_config: c.config }, { run: RUN, inputKey: 'input', appends: c.appends, model: c.model, checkpointed: false })
    : serviceActionGate('state: dict, node_id: str', RUN)

describe('the service-mode text of the 116 canvas-node cases', () => {
  it('equals the golden file', () => {
    const out = cases.map((c) => ({ name: c.name, type: c.type, kind: c.kind, code: serviceCode(c) }))
    expectGolden(join(GOLDEN, 'harness-nodes-service.json'), `[\n${out.map((c) => JSON.stringify(c)).join(',\n')}\n]\n`)
  })
  it('covers all thirteen node types and the gate', () => {
    expect(new Set(cases.map((c) => c.type)).size).toBe(14)
  })
})

// ─── Whole flows ─────────────────────────────────────────────────────────────

const flows = ['flows', 'packages/compiler/fixtures/flows']
  .flatMap((dir) => readdirSync(join(ROOT, dir)).filter((f) => f.startsWith('harness-') && f.endsWith('.json')).map((f) => ({ name: f.replace(/\.json$/, ''), path: join(ROOT, dir, f) })))
const targets: [string, (spec: RawSpec) => { code: string }][] = [
  ['langgraph', (spec) => compileLangGraph(spec, { harnessNodes: 'service' })],
  ['crewai', (spec) => compileCrewAI(spec, { harnessNodes: 'service' })],
  ['microsoft_agent_framework', (spec) => compileMaf(spec, {}, { harnessNodes: 'service' })],
]

describe.each(targets)('%s in service mode', (runtime, compile) => {
  it.each(flows)('$name matches the golden file', ({ name, path }) => {
    const code = compile(JSON.parse(readFileSync(path, 'utf8'))).code
    expectGolden(join(GOLDEN, 'service', runtime, `${name}.py.golden`), code)
  })

  it.each(flows)('$name has no in-process harness code', ({ path }) => {
    const spec = JSON.parse(readFileSync(path, 'utf8'))
    const code = compile(spec).code
    expect(code).not.toContain('from harness.')
    expect(code).not.toContain('_build_harness_run_state')
    // CrewAI runs only a control_state node as Python: its other harness nodes are tasks for a model, with no client
    const real = runtime !== 'crewai' || spec.nodes.some((n: { type: string }) => n.type === 'control_state')
    if (real) expect(code).toContain('buildaharness_harness_client')
  })
})

describe('the default is local', () => {
  const spec = JSON.parse(readFileSync(join(ROOT, 'packages/compiler/fixtures/flows/harness-control-state.json'), 'utf8')) as RawSpec
  it('writes the same code with no option, with local, and after a service compile', () => {
    for (const compile of [compileLangGraph, compileCrewAI, (s: RawSpec, o?: any) => compileMaf(s, {}, o)]) {
      const plain = compile(spec).code
      compile(spec, { harnessNodes: 'service' })
      expect(compile(spec, { harnessNodes: 'local' }).code).toBe(plain)
      expect(compile(spec).code).toBe(plain)
      expect(plain).toContain('from harness.')
    }
  })
})

describe('what service mode refuses at compile time, and the process helpers it serves', () => {
  const base = (extra: Record<string, unknown>): RawSpec =>
    ({ id: 'f', spec_version: '1.0.0', name: 'f', nodes: [{ id: 'i', type: 'input' }, extra, { id: 'o', type: 'output' }], edges: [{ from: 'i', to: extra['id'] }, { from: extra['id'], to: 'o' }] }) as unknown as RawSpec

  // D5 is served: the process helpers are the client's functions, and `harness_state` a snapshot
  it.each(['list_processes', 'load_process', 'get_current_step', 'complete_step'])('a fn_ref to harness.process_tools:%s compiles to the client module', (fn) => {
    const spec = base({ id: 't', type: 'transform', mode: 'fn_ref', fn_ref: `harness.process_tools:${fn}` })
    for (const compile of [
      () => compileLangGraph(spec, { harnessNodes: 'service' }),
      () => compileCrewAI(spec, { harnessNodes: 'service' }),
      () => compileMaf(spec, {}, { harnessNodes: 'service' }),
    ]) {
      const code = compile().code
      expect(code).toContain(`'buildaharness_harness_client'`)
      expect(code).toContain(`'${fn}'`)
      expect(code).not.toMatch(/'harness\.process_tools'/)
      expect(code).not.toMatch(/^\s*(from|import) harness\b/m)
    }
    // the spec given is not changed, and local mode is unchanged
    expect(JSON.stringify(spec)).toContain('harness.process_tools')
    expect(compileLangGraph(spec).code).toContain(`'harness.process_tools'`)
  })

  it('a local tool and a condition that name the process helpers are rewritten too', () => {
    const spec = base({ id: 'c', type: 'condition', branches: [{ condition: { fn_ref: 'harness.process_tools:get_current_step' }, target: 'o' }] }) as Record<string, any>
    spec['tools'] = { steps: { source: 'local', tool_ref: 'harness.process_tools:list_processes', description: 'd' } }
    expect(forService(spec as never)).toMatchObject({ tools: { steps: { tool_ref: 'buildaharness_harness_client:list_processes' } }, nodes: [{}, { branches: [{ condition: { fn_ref: 'buildaharness_harness_client:get_current_step' } }] }, {}] })
    expect(compileLangGraph(spec as never, { harnessNodes: 'service' }).code).toContain(`import_module('buildaharness_harness_client')`)
    // nothing to rewrite: the same object
    const plain = base({ id: 'a', type: 'annotation' })
    expect(forService(plain as never)).toBe(plain)
  })

  it('a fn_ref to a function of that name in the flow\'s own module is the flow\'s business', () => {
    const code = compileLangGraph(base({ id: 't', type: 'transform', mode: 'fn_ref', fn_ref: 'mymod:harness_state' }), { harnessNodes: 'service' }).code
    expect(code).toContain(`'mymod'`)
  })

  it('unservedFeatures names what service mode refuses, and is empty for a flow that compiles in it', () => {
    expect(unservedFeatures(base({ id: 't', type: 'transform', mode: 'fn_ref', fn_ref: 'harness.process_tools:get_current_step' }) as never)).toEqual([])
    expect(unservedFeatures(base({ id: 'a', type: 'annotation' }) as never)).toEqual([])
    const found = unservedFeatures({ harness_meta: { input_key: 3 }, nodes: [] } as never)
    expect(found.map((f) => f.feature)).toEqual(['harness_meta.input_key that is not a string'])
    // the same text compileLangGraph refuses with
    expect(() => compileLangGraph({ ...(base({ id: 'a', type: 'annotation' }) as object), harness_meta: { input_key: 3 } } as never, { harnessNodes: 'service' })).toThrow(found[0]!.message)
  })

  it('an unknown mode', () => {
    expect(() => compileLangGraph(base({ id: 'a', type: 'annotation' }), { harnessNodes: 'remote' as never })).toThrow(/'local' or 'service'/)
  })

  it('Mastra, which runs its harness in TypeScript', () => {
    const spec = JSON.parse(readFileSync(join(ROOT, 'packages/compiler/fixtures/flows/harness-control-state.json'), 'utf8'))
    expect(() => generateCode(spec, 'mastra', {}, undefined, undefined, { harnessNodes: 'service' })).toThrow(/Python targets/)
  })

  it('compileSpec takes the option too', () => {
    const spec = JSON.parse(readFileSync(join(ROOT, 'packages/compiler/fixtures/flows/harness-control-state.json'), 'utf8'))
    spec.harness_meta = { enabled: true }
    const result = compileSpec(spec, 'langgraph', undefined, undefined, { harnessNodes: 'service' })
    expect(result.code).toContain('_harness_node(')
  })
})
