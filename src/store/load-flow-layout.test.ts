// The checked-in Aielia flows have no positions; the canvas has to be able to show one.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseFlowSpec, type FlowSpec } from '../spec/schema'
import { validateCrossRefs } from '../spec/validation'
import { useCanvasStore } from './index'

// Read as data: the canvas does not depend on aielia (the layer rule), it only opens its flow files.
const catchUp = JSON.parse(readFileSync(resolve(process.cwd(), 'packages/aielia/src/mail-flow/catch-up.flow.json'), 'utf8')) as { nodes: object[] }

describe('the mail catch-up flow in the canvas', () => {
  it('loads without errors, each node on its own spot, left to right', () => {
    const parsed = parseFlowSpec(catchUp)
    expect(parsed.success).toBe(true)
    expect(validateCrossRefs(parsed.data as FlowSpec)).toEqual([])
    useCanvasStore.getState().loadFlow(parsed.data as FlowSpec)
    const nodes = useCanvasStore.getState().nodes
    expect(nodes.map((n) => n.type)).toEqual(['input', 'registered_node', 'map_nodes', 'output'])
    const xs = nodes.map((n) => n.position.x)
    expect(xs).toEqual([...xs].sort((a, b) => a - b))
    expect(new Set(xs).size).toBe(4)
  })

  it('exports what it loaded', () => {
    useCanvasStore.getState().loadFlow(parseFlowSpec(catchUp).data as FlowSpec)
    const out = useCanvasStore.getState().exportSpec()
    expect(out?.nodes.map(({ position: _drop, ...n }) => n)).toEqual(catchUp.nodes)
  })

  it('keeps the positions of a flow that has them', () => {
    const placed = { ...catchUp, nodes: catchUp.nodes.map((n, i) => ({ ...n, position: { x: i, y: 3 } })) }
    useCanvasStore.getState().loadFlow(parseFlowSpec(placed).data as FlowSpec)
    expect(useCanvasStore.getState().nodes.map((n) => n.position)).toEqual([0, 1, 2, 3].map((x) => ({ x, y: 3 })))
  })
})
