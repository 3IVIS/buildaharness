// @vitest-environment node
// Which settings of the harness node types a spec may carry.
import { describe, it, expect } from 'vitest'
import { validateSpec, SpecValidationError } from './validate'

const spec = (node: Record<string, unknown>, meta: Record<string, unknown> | undefined = { harness_version: '1.0', enabled: true }) => ({
  spec_version: '1.0.0',
  id: 'test-flow',
  name: 'Test',
  ...(meta ? { harness_meta: meta } : {}),
  nodes: [{ id: 'in', type: 'input', output_schema: {} }, { id: 'n', ...node }, { id: 'out', type: 'output' }],
  edges: [{ id: 'e1', type: 'direct', from: 'in', to: 'n' }, { id: 'e2', type: 'direct', from: 'n', to: 'out' }],
})

describe('harness node settings', () => {
  it.each([
    ['world_model', { display_mode: 'summary', max_beliefs_shown: 10 }],
    ['hypothesis_set', { max_hypotheses_shown: 5 }],
    ['control_state', undefined],
    ['task_graph_node', { max_tasks_shown: 20 }],
    ['verification_gate', { enabled_layers: ['syntax', 'unit', 'integration'] }],
    ['recovery_node', { strategy_order_override: ['MINIMAL_FIX', 'ESCALATE'] }],
    ['evidence_store_node', { max_evidence_shown: 20 }],
    ['experience_store_node', undefined],
    ['reviewer_pass', undefined],
    ['gather_evidence', { source_tool: 'grep', evidence_type: 'OBSERVATION' }],
  ])('accepts %s with %j', (type, harness_config) => {
    expect(() => validateSpec(spec({ type, harness_config }))).not.toThrow()
  })

  it.each([
    ['world_model', { display_mode: 'invalid' }, 'display_mode'],
    ['hypothesis_set', { max_hypotheses_shown: 0 }, 'max_hypotheses_shown'],
    ['task_graph_node', { max_tasks_shown: 0 }, 'max_tasks_shown'],
    ['evidence_store_node', { max_evidence_shown: 0 }, 'max_evidence_shown'],
    ['verification_gate', { enabled_layers: ['syntax', 'not_a_real_layer'] }, 'not_a_real_layer'],
    ['recovery_node', { strategy_order_override: ['MINIMAL_FIX', 'NOT_A_STRATEGY'] }, 'NOT_A_STRATEGY'],
  ])('refuses %s with %j', (type, harness_config, named) => {
    const run = () => validateSpec(spec({ type, harness_config }))
    expect(run).toThrow(SpecValidationError)
    expect(run).toThrow(named)
  })

  it.each([undefined, { harness_version: '1.0', enabled: false }])('refuses a harness node when harness_meta is %j', (meta) => {
    // `undefined` would take the default above, so build that spec without the key.
    const flow = spec({ type: 'control_state' }, meta ?? { enabled: false }) as Record<string, unknown>
    if (!meta) delete flow['harness_meta']
    expect(() => validateSpec(flow)).toThrow('harness_meta.enabled')
  })
})
