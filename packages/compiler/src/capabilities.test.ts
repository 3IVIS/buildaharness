// @vitest-environment node
// What a spec asks of a runtime, what each runtime declares, and what compileSpec does with the two.
// Ported from adapter/tests/test_capability_manifest.py.
import { describe, it, expect } from 'vitest'
import { compileSpec, requiredCapabilities, CompileError, RUNTIMES } from './compile'
import { RUNTIME_CAPABILITIES } from './support-generated'
import type { RawSpec } from './types'

const CAPABILITIES = ['durable_checkpoint', 'human_interrupt', 'parallel_join', 'transactional_tool', 'streaming_tokens']

const flow = (flowConfig: object = {}, middle: object[] = [], extra: object = {}) =>
  ({
    spec_version: '1.0.0',
    id: 'a',
    flow_config: flowConfig,
    nodes: [{ id: 'i', type: 'input' }, ...middle, { id: 'o', type: 'output' }],
    edges: [{ from: 'i', to: 'o' }],
    ...extra,
  }) as unknown as RawSpec

const required = (spec: RawSpec) => [...requiredCapabilities(spec)]

describe('requiredCapabilities', () => {
  it.each([
    ['a plain flow', flow(), []],
    ['no flow_config at all', { nodes: [{ id: 'i', type: 'input' }] } as RawSpec, []],
    ['checkpoint enabled', flow({ checkpoint: { enabled: true } }), ['durable_checkpoint']],
    ['checkpoint disabled', flow({ checkpoint: { enabled: false } }), []],
    ['token streaming', flow({ streaming: { enabled: true, mode: 'tokens' } }), ['streaming_tokens']],
    ['update streaming', flow({ streaming: { enabled: true, mode: 'updates' } }), []],
    ['a breakpoint node', flow({}, [{ id: 'h', type: 'hitl_breakpoint' }]), ['human_interrupt']],
    ['human tool approval', flow({}, [{ id: 'r', type: 'agent_role', config: { tool_approval: 'human' } }]), ['human_interrupt']],
    ['automatic tool approval', flow({}, [{ id: 'r', type: 'agent_role', config: { tool_approval: 'auto' } }]), []],
    ['a join node', flow({}, [{ id: 'j', type: 'parallel_join' }]), ['parallel_join']],
    // No ToolDef field declares transactional semantics, so no spec shape asks for it.
    ['a tool claiming to be transactional', flow({}, [], { tools: { t1: { source: 'local', tool_ref: './x:fn', transactional: true } } }), []],
  ])('%s', (_name, spec, expected) => {
    expect(required(spec)).toEqual(expected)
  })
})

describe('the runtimes and their declared capabilities', () => {
  it('declares every capability for every runtime', () => {
    expect(Object.keys(RUNTIME_CAPABILITIES).sort()).toEqual([...RUNTIMES].sort())
    for (const runtime of RUNTIMES) expect(Object.keys(RUNTIME_CAPABILITIES[runtime]!).sort(), runtime).toEqual([...CAPABILITIES].sort())
  })

  // Measured by running the exports (spec/support.json): crewai asks for a person at a console prompt, and runs
  // parallel branches only when they are agents. Neither is "missing", so such flows are still accepted.
  it.each(RUNTIMES)('%s: human_interrupt and parallel_join', (runtime) => {
    const expected = runtime === 'crewai' ? 'partial' : 'full'
    expect(RUNTIME_CAPABILITIES[runtime]!['human_interrupt']).toBe(expected)
    expect(RUNTIME_CAPABILITIES[runtime]!['parallel_join']).toBe(expected)
  })
})

describe('compileSpec and capabilities', () => {
  it.each(RUNTIMES)('%s compiles a plain flow without warnings about capabilities', (runtime) => {
    expect(compileSpec(flow(), runtime).warnings.filter((w) => w.includes('capability'))).toEqual([])
  })

  it('refuses a missing capability (checkpoints on Mastra), naming it', () => {
    const spec = flow({ checkpoint: { enabled: true } })
    expect(() => compileSpec(spec, 'mastra')).toThrow(CompileError)
    expect(() => compileSpec(spec, 'mastra')).toThrow("does not support capability(ies) ['durable_checkpoint']")
  })

  it('warns once about a partial capability (checkpoints on LangGraph) and still compiles', () => {
    const result = compileSpec(flow({ checkpoint: { enabled: true } }), 'langgraph')
    const warnings = result.warnings.filter((w) => w.includes('partially supports'))
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain("'durable_checkpoint'")
    expect(result.code).not.toBe('')
  })
})
