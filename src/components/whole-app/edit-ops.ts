// What the gestures on the whole-app canvas mean for the design file. A design's flow is a straight line of steps (a step may be a condition
// with two sides), not a free graph, so: dropping a part on a lane adds a step at the end of that action's line; dragging a step past its
// neighbours reorders the line; drawing an arrow from A to B puts B right after A; deleting removes the step. Pure: no React, no store.
import { parseFlowTree } from '../../design/flow-tree'
import type { Json } from '../../design/design-state'

/** The ids of the items on an action's main line, in order (steps, and conditions as one item each); null when the flow is not one the design can edit as a line. */
export function mainLine(flow: unknown): string[] | null {
  const tree = parseFlowTree(flow as Json)
  return tree ? tree.main.map((i) => String(i.node.id)) : null
}

/** The one-place moves that take the item at index `from` to index `to`. */
export function movesBetween(from: number, to: number): (-1 | 1)[] {
  return Array.from({ length: Math.abs(to - from) }, () => (to > from ? 1 : -1))
}

/** Where `moving` belongs in the line if it is put where it was dropped: after every other item whose centre is to its left. */
export function indexByX(order: string[], centreOf: (id: string) => number, moving: string, movingCentre: number): number {
  return order.filter((id) => id !== moving && centreOf(id) < movingCentre).length
}

/** The index `target` has to move to so that it runs right after `source` (`'start'` for first). Null when there is nothing to do: the same item, or a target that is not on the line. */
export function indexAfter(order: string[], source: string, target: string): number | null {
  const t = order.indexOf(target)
  if (t < 0 || source === target) return null
  if (source === 'start') return 0
  const s = order.indexOf(source)
  if (s < 0) return null
  // taking the target out first shifts everything after it one place left
  return s < t ? s + 1 : s
}

interface Rect { id: string; x: number; y: number; w: number; h: number }

/** The lane that contains a point (in canvas coordinates), or undefined. */
export function laneAt(lanes: Rect[], p: { x: number; y: number }): string | undefined {
  return lanes.find((l) => p.x >= l.x && p.x <= l.x + l.w && p.y >= l.y && p.y <= l.y + l.h)?.id
}
