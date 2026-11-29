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
