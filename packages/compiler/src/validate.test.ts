// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { validateSpec, checkFnRef, SpecValidationError } from './validate'
import { compileSpec, CompileError } from './compile'

const flow = (extra: object = {}, middle: object[] = []) => ({
  spec_version: '1.0.0',
  id: 'a',
  nodes: [{ id: 'i', type: 'input' }, ...middle, { id: 'o', type: 'output' }],
  edges: [{ from: 'i', to: 'o' }],
  ...extra,
})

describe('validateSpec', () => {
  it.each([
    [{ nodes: [] }, 'spec.nodes must be a non-empty array'],
    [flow({ spec_version: '9' }), "Unsupported spec_version '9'. Expected one of: ['0.2.0', '1.0.0']."],
    [flow({}, [{ id: 'w', type: 'world_model' }]), "Harness node type(s) ['world_model'] found in spec"],
    [flow({ harness_meta: { enabled: true } }, [{ id: 'w', type: 'world_model', harness_config: { max_beliefs_shown: 0 } }]), 'must be a positive integer'],
    [flow({}, [{ id: 'c', type: 'condition', branches: 'x' }]), 'must be a list of objects'],
    [flow({}, [{ id: 'c', type: 'condition', branches: [{ condition: { type: 'expr', expr: "len('x')" } }] }]), 'unsupported condition expression'],
  ])('refuses %j', (spec, message) => {
    expect(() => validateSpec(spec)).toThrow(SpecValidationError)
    expect(() => validateSpec(spec)).toThrow(message)
  })

  it.each(['a:b:c', '../x', 'x;y', '$(x)', 'a b', 'a|b'])('refuses the fn_ref %j', (ref) => {
    expect(() => checkFnRef(ref, 'fn_ref')).toThrow('Invalid fn_ref')
  })

  it.each(['module.path:function', '@scope/pkg/export', './local:fn', ''])('accepts the fn_ref %j', (ref) => {
    expect(() => checkFnRef(ref, 'fn_ref')).not.toThrow()
  })
})

// The rest of adapter/tests/test_spec_and_compile.py's validation cases.
describe('validateSpec: structure and fn_refs', () => {
  it('accepts a minimal flow', () => {
    expect(() => validateSpec(flow())).not.toThrow()
  })

  it.each([
    ['no nodes key', { spec_version: '0.2.0', id: 'x', edges: [] }, 'spec.nodes must be a non-empty array'],
    ['an old version', flow({ spec_version: '0.1.0' }), 'spec_version'],
    ['no input node', flow({ nodes: [{ id: 'o', type: 'output' }] }), 'at least one input node'],
    ['no output node', flow({ nodes: [{ id: 'i', type: 'input' }] }), 'at least one output node'],
  ])('refuses %s with status 400', (_name, spec, message) => {
    expect(() => validateSpec(spec)).toThrow(message)
    expect(() => validateSpec(spec)).toThrow(expect.objectContaining({ status: 400 }))
  })

  it.each([
    'my_module:transform', 'my_pkg.sub.module:my_func', 'transforms:join_reducer', 'a:b',
    '@canvas/flows-rag/formatChunks', '@langchain/community/tools/TavilySearch', './local/path:fn', '@scope/pkg',
  ])('accepts the fn_ref %j', (ref) => {
    expect(() => checkFnRef(ref, 'fn_ref')).not.toThrow()
  })

  it.each([
    '../../../etc/passwd', 'os.path:join; import os', "__import__('os')", 'module:func with space',
    'module:func`evil`', 'module|pipe', 'module&chain', '$ENV_VAR', 'module:func:extra',
  ])('refuses the fn_ref %j', (ref) => {
    expect(() => checkFnRef(ref, 'test fn_ref')).toThrow('Invalid test fn_ref')
  })

  // A crafted ref is refused wherever a spec can carry one, before anything is compiled.
  it.each([
    ['a transform', {}, { id: 't', type: 'transform', mode: 'fn_ref', fn_ref: '../../../etc/passwd' }],
    ['a join reducer', {}, { id: 't', type: 'parallel_join', join_reducer: 'fn_ref', join_fn_ref: 'a;b' }],
    ['a branch condition', {}, { id: 't', type: 'condition', branches: [{ condition: { type: 'fn_ref', fn_ref: 'a b' }, target: 'o' }] }],
    ['a speaker selector', {}, { id: 't', type: 'agent_debate', config: { speaker_selection_fn_ref: 'a|b' } }],
    ['an invoked tool', { tools: { x: { tool_ref: 'os.path:join; import os' } } }, { id: 't', type: 'tool_invoke', tool_id: 'x' }],
  ])('compileSpec refuses a bad fn_ref on %s', (_name, extra, node) => {
    expect(() => compileSpec(flow(extra, [node]))).toThrow(SpecValidationError)
    expect(() => compileSpec(flow(extra, [node]))).toThrow('Invalid')
  })
})

describe('compileSpec', () => {
  it('compiles with the preferred runtime, defaulting to LangGraph', () => {
    expect(compileSpec(flow()).runtime).toBe('langgraph')
    expect(compileSpec(flow({ runtime_hints: { preferred_adapter: 'mastra' } })).runtime).toBe('mastra')
    expect(compileSpec(flow(), 'CrewAI').code).toContain('CrewAI')
  })

  it('refuses an unknown runtime with 400', () => {
    expect(() => compileSpec(flow(), 'toString')).toThrow("Unknown runtime 'tostring'")
  })

  it('refuses a missing capability with 422 and warns about a partial one', () => {
    const checkpoint = flow({ flow_config: { checkpoint: { enabled: true } } })
    try {
      compileSpec(checkpoint, 'mastra')
      throw new Error('should have refused')
    } catch (error) {
      expect(error).toBeInstanceOf(CompileError)
      expect((error as CompileError).status).toBe(422)
    }
    expect(compileSpec(checkpoint, 'langgraph').warnings[0]).toContain("only partially supports required capability 'durable_checkpoint'")
  })
})
