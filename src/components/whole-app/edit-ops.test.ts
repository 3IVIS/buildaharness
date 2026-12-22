import { describe, expect, it } from 'vitest'
import { indexAfter, indexByX, laneAt, mainLine, movesBetween } from './edit-ops'

const flow = (ids: string[]) => ({
  spec_version: '1.0.0', id: 'f',
  nodes: [{ id: 'start', type: 'input' }, ...ids.map((id) => ({ id, type: 'registered_node', node_id: 'parts.documents', node_version: 1, config: { operation: 'listDocuments' } })), { id: 'end', type: 'output' }],
  edges: ['start', ...ids, 'end'].slice(0, -1).map((from, i, a) => ({ from, to: [...a.slice(1), 'end'][i], type: 'direct' })),
})

describe('edits on the whole-app canvas, as the design file understands them', () => {
  it('reads the main line of a flow in order, and refuses a flow it cannot hold as a line', () => {
    expect(mainLine(flow(['a', 'b', 'c']))).toEqual(['a', 'b', 'c'])
    expect(mainLine(flow([]))).toEqual([])
    expect(mainLine({ nodes: [], edges: [] })).toBeNull()
    expect(mainLine(undefined)).toBeNull()
  })
  it('turns a move from one place to another into one-place moves', () => {
    expect(movesBetween(0, 2)).toEqual([1, 1])
    expect(movesBetween(3, 1)).toEqual([-1, -1])
    expect(movesBetween(2, 2)).toEqual([])
  })
  it('puts a dragged step where it was dropped: after every other step whose centre is to its left', () => {
    const centres: Record<string, number> = { a: 100, b: 300, c: 500 }
    const at = (id: string) => centres[id]!
    expect(indexByX(['a', 'b', 'c'], at, 'a', 420)).toBe(1)
    expect(indexByX(['a', 'b', 'c'], at, 'c', 50)).toBe(0)
    expect(indexByX(['a', 'b', 'c'], at, 'b', 300)).toBe(1)
  })
  it('works out where a step goes when an arrow is drawn from another step to it', () => {
    const order = ['a', 'b', 'c', 'd']
    expect(indexAfter(order, 'a', 'c')).toBe(1) // c right after a: a c b d
    expect(indexAfter(order, 'd', 'a')).toBe(3) // a right after d: b c d a
    expect(indexAfter(order, 'start', 'c')).toBe(0)
    expect(indexAfter(order, 'b', 'c')).toBe(2) // already right after b: no change
    expect(indexAfter(order, 'a', 'a')).toBeNull()
    expect(indexAfter(order, 'a', 'zzz')).toBeNull()
    expect(indexAfter(order, 'zzz', 'a')).toBeNull()
  })
  it('finds the lane a point is in', () => {
    const lanes = [{ id: 'review', x: 0, y: 0, w: 400, h: 100 }, { id: 'list', x: 0, y: 120, w: 400, h: 100 }]
    expect(laneAt(lanes, { x: 50, y: 130 })).toBe('list')
    expect(laneAt(lanes, { x: 50, y: 110 })).toBeUndefined()
    expect(laneAt(lanes, { x: 500, y: 10 })).toBeUndefined()
  })
})
