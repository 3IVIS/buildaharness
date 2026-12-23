import { describe, expect, it } from 'vitest'
import { graphBoxAt, graphLayout } from './graph-layout'
import type { GraphLayoutEngine } from './plan-viewer/plan-layout'

// A stand-in engine that puts the nodes in one row, in the order given: enough to check what the part asks of it and does with the answer.
const rowEngine: GraphLayoutEngine = {
  graphlib: {
    Graph: class {
      nodes = new Map<string, { width: number; height: number; x?: number; y?: number }>()
      setGraph() {}
      setDefaultEdgeLabel() {}
      setEdge() {}
      setNode(id: string, size: { width: number; height: number }) { this.nodes.set(id, size) }
      node(id: string) { return this.nodes.get(id) }
    },
  },
  layout(g) {
    let left = 0
    for (const n of g.nodes.values()) {
      Object.assign(n, { x: left + n.width / 2, y: n.height / 2 })
      left += n.width + 10
    }
  },
}

// Rooms of a house move: a neutral tree with its own item type.
const items = [
  { id: 'kitchen', order: 0, boxes: 4 },
  { id: 'plates', parentId: 'kitchen', order: 0, boxes: 2 },
  { id: 'pans', parentId: 'kitchen', order: 1, boxes: 2 },
  { id: 'van', order: 1, boxes: 0 },
]
const links = [{ id: 'l1', from: 'plates', to: 'van' }, { id: 'l2', from: 'pans', to: 'van' }]

describe('graphLayout', () => {
  it('draws a parent as a frame around its children', () => {
    const { boxes, arrows } = graphLayout(rowEngine, { items, links })
    expect(boxes.map((b) => [b.id, b.kind])).toEqual([['kitchen', 'frame'], ['plates', 'task'], ['pans', 'task'], ['van', 'task']])
    const [frame, plates] = boxes
    expect(plates!.x).toBeGreaterThan(frame!.x)
    expect(plates!.y).toBeGreaterThan(frame!.y)
    expect(graphBoxAt(boxes, plates!.x + 1, plates!.y + 1)!.id).toBe('plates')
    expect(arrows).toHaveLength(2)
  })

  it('stands a closed parent in for its children, with one arrow for their links', () => {
    const { boxes, arrows } = graphLayout(rowEngine, { items, links, closed: new Set(['kitchen']) })
    expect(boxes.map((b) => [b.id, b.kind])).toEqual([['kitchen', 'closed'], ['van', 'task']])
    expect(arrows.map((a) => [a.from, a.to, a.links.map((l) => l.id)])).toEqual([['kitchen', 'van', ['l1', 'l2']]])
    expect(graphBoxAt(boxes, -5, -5)).toBeUndefined()
  })
})
