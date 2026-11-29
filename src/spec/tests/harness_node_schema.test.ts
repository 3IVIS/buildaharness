import { describe, it, expect } from 'vitest'
// The strict, published schema (the canvas's own parseFlowSpec is the lenient editor one).
import { FlowSpec } from '@buildaharness/flow-spec'

const flow = (harness_config: Record<string, unknown>) => ({
  spec_version: '1.0.0',
  id: 'test-harness-flow',
  name: 'Test',
  harness_meta: { harness_version: '1.0', enabled: true },
  nodes: [
    { id: 'input-1', type: 'input', position: { x: 0, y: 0 }, output_schema: {} },
    { id: 'ge-1', type: 'gather_evidence', position: { x: 150, y: 0 }, harness_config },
    { id: 'output-1', type: 'output', position: { x: 300, y: 0 } },
  ],
  edges: [
    { id: 'e1', type: 'direct', from: 'input-1', to: 'ge-1' },
    { id: 'e2', type: 'direct', from: 'ge-1', to: 'output-1' },
  ],
})

describe('harness nodes in the flow spec', () => {
  it('accepts a gather_evidence node with a source tool and an evidence type', () => {
    expect(() => FlowSpec.parse(flow({ source_tool: 'grep', evidence_type: 'OBSERVATION' }))).not.toThrow()
  })

  it('refuses an evidence type outside the three kinds', () => {
    expect(() => FlowSpec.parse(flow({ source_tool: 'grep', evidence_type: 'RUMOUR' }))).toThrow()
  })
})
