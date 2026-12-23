/**
 * Part: where the boxes, frames and arrows of a dependency graph go. A tree of items is drawn with each parent as a frame
 * around its children, earlier work to the left; a closed parent is one box. Each frame is laid out on its own, inner
 * frames first, so no two boxes can overlap. No screen and no words. Pure: nothing given is changed.
 */
import { outlineRows } from './outline-edit'
import type { GraphLayoutEngine } from './plan-viewer/plan-layout'
import type { TreeItem } from './work-tree'

export interface GraphLayoutLink {
  id: string
  from: string
  to: string
}

export interface GraphSizes {
  boxWidth: number
  boxHeight: number
  /** Room at the top of a frame for its title. */
  frameHeader: number
  padding: number
  /** Between boxes above one another, and between one rank and the next. */
  nodeGap: number
  rankGap: number
}

export const GRAPH_SIZES: GraphSizes = { boxWidth: 168, boxHeight: 40, frameHeader: 28, padding: 12, nodeGap: 16, rankGap: 44 }

export interface GraphBox {
  id: string
  kind: 'task' | 'frame' | 'closed'
  x: number
  y: number
  width: number
  height: number
  /** 0 for a top-level item. */
  depth: number
}

export interface GraphArrow<L> {
  /** The boxes it joins: an end inside a closed parent is that parent's box. */
  from: string
  to: string
  /** The links this arrow stands for; more than one only where a parent is closed. */
  links: L[]
  /** From the right side of the earlier box to the left side of the later one. */
  start: [number, number]
  end: [number, number]
}

export interface GraphLayout<L> {
  /** Every frame comes before what is inside it, so drawing in order puts children on top. */
  boxes: GraphBox[]
  arrows: GraphArrow<L>[]
  width: number
  height: number
}

export interface GraphInput<L extends GraphLayoutLink = GraphLayoutLink> {
  items: readonly TreeItem[]
  links: readonly L[]
  closed?: ReadonlySet<string>
  sizes?: Partial<GraphSizes>
}

export function graphLayout<L extends GraphLayoutLink>(engine: GraphLayoutEngine, input: GraphInput<L>): GraphLayout<L> {
  const size = { ...GRAPH_SIZES, ...input.sizes }
  const rows = outlineRows(input.items, input.closed)
  const parentOf = new Map(input.items.map((i) => [i.id, i.parentId]))
  const shown = new Set(rows.map((r) => r.item.id))
  /** The box that stands for an item: itself, or the nearest one above it that shows. */
  const standIn = (id: string): string | undefined => {
    for (let at: string | undefined = id; at !== undefined; at = parentOf.get(at)) if (shown.has(at)) return at
    return undefined
  }
  /** An item and everything above it, top first. */
  const path = (id: string): string[] => {
    const out: string[] = []
    for (let at: string | undefined = id; at !== undefined; at = parentOf.get(at)) out.unshift(at)
    return out
  }

  const arrows = new Map<string, { from: string; to: string; links: L[] }>()
  /** By frame ('' is the top level): the pairs of its children that something inside them depends on. */
  const order = new Map<string, [string, string][]>()
  for (const link of input.links) {
    const from = standIn(link.from)
    const to = standIn(link.to)
    if (from === undefined || to === undefined || from === to) continue
    const key = JSON.stringify([from, to])
    const arrow = arrows.get(key)
    if (arrow) {
      arrow.links.push(link)
      continue
    }
    arrows.set(key, { from, to, links: [link] })
    const a = path(from)
    const b = path(to)
    let i = 0
    while (i < a.length && i < b.length && a[i] === b[i]) i++
    // One end inside the other has no order to draw.
    if (i >= a.length || i >= b.length) continue
    const frame = i === 0 ? '' : a[i - 1]!
    order.set(frame, [...(order.get(frame) ?? []), [a[i]!, b[i]!]])
  }

  const children = new Map<string, string[]>()
  for (const r of rows) {
    const frame = r.item.parentId ?? ''
    children.set(frame, [...(children.get(frame) ?? []), r.item.id])
  }

  /** Each item's size, and its place inside its frame's content. */
  const own = new Map<string, { width: number; height: number; x: number; y: number }>()
  function arrange(frame: string): { width: number; height: number } {
    const ids = children.get(frame) ?? []
    for (const id of ids) {
      const inner = children.has(id) ? arrange(id) : undefined
      own.set(id, {
        width: inner ? Math.max(inner.width + size.padding * 2, size.boxWidth) : size.boxWidth,
        height: inner ? inner.height + size.frameHeader + size.padding : size.boxHeight,
        x: 0,
        y: 0,
      })
    }
    if (ids.length === 0) return { width: 0, height: 0 }
    const g = new engine.graphlib.Graph()
    g.setGraph({ rankdir: 'LR', nodesep: size.nodeGap, ranksep: size.rankGap, marginx: 0, marginy: 0 })
    g.setDefaultEdgeLabel(() => ({}))
    for (const id of ids) g.setNode(id, { width: own.get(id)!.width, height: own.get(id)!.height })
    for (const [a, b] of order.get(frame) ?? []) g.setEdge(a, b)
    engine.layout(g)
    for (const id of ids) {
      const box = own.get(id)!
      const at = g.node(id) as { x: number; y: number }
      box.x = at.x - box.width / 2
      box.y = at.y - box.height / 2
    }
    const left = Math.min(...ids.map((id) => own.get(id)!.x))
    const top = Math.min(...ids.map((id) => own.get(id)!.y))
    let width = 0
    let height = 0
    for (const id of ids) {
      const box = own.get(id)!
      box.x = Math.round(box.x - left)
      box.y = Math.round(box.y - top)
      width = Math.max(width, box.x + box.width)
      height = Math.max(height, box.y + box.height)
    }
    return { width, height }
  }
  const total = arrange('')

  const placed = new Map<string, GraphBox>()
  // Rows are in reading order, so a parent is placed before its children.
  for (const r of rows) {
    const at = own.get(r.item.id)!
    const frame = r.item.parentId === undefined ? undefined : placed.get(r.item.parentId)
    placed.set(r.item.id, {
      id: r.item.id,
      kind: r.closed ? 'closed' : r.hasChildren ? 'frame' : 'task',
      x: at.x + (frame ? frame.x + size.padding : size.padding),
      y: at.y + (frame ? frame.y + size.frameHeader : size.padding),
      width: at.width,
      height: at.height,
      depth: r.depth,
    })
  }

  return {
    boxes: [...placed.values()],
    arrows: [...arrows.values()].map((a) => {
      const from = placed.get(a.from)!
      const to = placed.get(a.to)!
      return { ...a, start: [from.x + from.width, from.y + from.height / 2], end: [to.x, to.y + to.height / 2] }
    }),
    width: total.width + size.padding * 2,
    height: total.height + size.padding * 2,
  }
}

/** The innermost box at a point, for dropping one box on another. */
export function graphBoxAt(boxes: readonly GraphBox[], x: number, y: number): GraphBox | undefined {
  let found: GraphBox | undefined
  for (const b of boxes) {
    if (x >= b.x && x <= b.x + b.width && y >= b.y && y <= b.y + b.height && (!found || b.depth >= found.depth)) found = b
  }
  return found
}
