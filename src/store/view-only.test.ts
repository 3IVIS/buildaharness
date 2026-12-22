// The whole-app view puts a design's boxes on the canvas, which is the same store that holds the person's own flow file and saves it to
// local storage. While `_viewOnly` is set, nothing the view puts there may be saved over what the person had.
import { beforeEach, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseFlowSpec, type FlowSpec } from '../spec/schema'
import { useCanvasStore } from './index'

const example = JSON.parse(readFileSync(resolve(process.cwd(), 'packages/node-service/src/review-example/flow.json'), 'utf8')) as object
const parsed = parseFlowSpec(example)
const flow = parsed.data as FlowSpec

const own = flow.nodes.map((n) => (n as { id: string }).id)
const savedNodeIds = (): string[] => {
  const raw = localStorage.getItem('buildaharness:current')
  return raw ? (JSON.parse(raw).state.nodes as { id: string }[]).map((n) => n.id) : []
}

describe('the canvas store in view-only mode', () => {
  beforeEach(() => { useCanvasStore.setState({ _viewOnly: false }); useCanvasStore.getState().loadFlow(flow) })

  it('saves the person\'s own flow as before', () => {
    expect(savedNodeIds()).toEqual(own)
  })
  it('does not save what the view puts on the canvas, and saves again when it leaves', () => {
    useCanvasStore.setState({ _viewOnly: true })
    useCanvasStore.setState({ nodes: [{ id: 'lane::x', type: 'lane', position: { x: 0, y: 0 }, data: {} }], edges: [] })
    expect(savedNodeIds()).toEqual(own)
    useCanvasStore.setState({ _viewOnly: false })
    useCanvasStore.getState().loadFlow(flow)
    expect(savedNodeIds()).toEqual(own)
  })
})
