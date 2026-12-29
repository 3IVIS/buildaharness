// Turning a flow file (a FlowSpec) into the boxes and arrows the canvas draws, and laying them out. Pure: no store, no browser. The flow
// editor (the store's loadFlow) and the whole-app view (src/components/whole-app) both use this, so a flow looks the same in both.
import type { Edge as XYEdge } from '@xyflow/react'
import dagre from '@dagrejs/dagre'
import type { FlowSpec } from '../spec/schema'
import type { CanvasNode } from './index'

/** The boxes and arrows of a flow, as the canvas draws them. Positions are the file's own when it has them, else all at the origin. */
export function specToGraph(spec: FlowSpec): { nodes: CanvasNode[]; edges: XYEdge[] } {
  const nodes: CanvasNode[] = spec.nodes.map((n) => {
    const { id, type, position, label, description, runtime_support, ...rest } = n as Record<string, unknown>
    return {
      id: id as string, type: type as string,
      position: (position as { x: number; y: number }) ?? { x: 0, y: 0 },
      data: { label, description, runtime_support, ...rest },
    }
  })

  const edges: XYEdge[] = spec.edges.flatMap((e, i) => {
    if (e.type === 'conditional') {
      // only a condition node's branches can be edited; any other conditional edge is carried with its arrows to be saved again
      const held = spec.nodes.some((n) => n.id === e.from && n.type === 'condition') ? {} : { original: e }
      const branchEdges: XYEdge[] = e.branches.map((branch, bi) => ({
        id:     `${e.id ?? `e-${i}`}-b${bi}`,
        source: e.from,
        target: branch.to,
        type:   'conditional',
        data:   { label: branch.label ?? '', ...held },
      }))
      const branchTargets = new Set(e.branches.map((b) => b.to))
      if (!branchTargets.has(e.default_target)) {
        branchEdges.push({
          id:     `${e.id ?? `e-${i}`}-default`,
          source: e.from,
          target: e.default_target,
          type:   'conditional',
          data:   { label: 'default', ...held },
        })
      }
      return branchEdges
    }
    const edgeData   = (e as Record<string, unknown>).data as Record<string, unknown> | undefined
    const visualType = (edgeData?.visual_type as string | undefined) ?? 'direct'
    return [{
      id: e.id ?? `e-${i}`, source: e.from, target: e.to,
      type: visualType,
      data: { label: e.label ?? '', context_from: e.context_from ?? [] },
    }]
  })
  return { nodes, edges }
}

export const NODE_W = 248
export const NODE_H = 86

/** Left to right layout (dagre), for a flow written by hand that has no positions. A tighter spacing and taller boxes are for the whole-app view. */
export function computeLayout(nodes: CanvasNode[], edges: XYEdge[], spacing: { nodesep?: number; ranksep?: number; margin?: number; height?: number } = {}): CanvasNode[] {
  const h = spacing.height ?? NODE_H
  const m = spacing.margin ?? 60
  const g = new dagre.graphlib.Graph()
  g.setDefaultEdgeLabel(() => ({}))
  g.setGraph({ rankdir: 'LR', nodesep: spacing.nodesep ?? 50, ranksep: spacing.ranksep ?? 100, marginx: m, marginy: m })
  nodes.forEach((n) => g.setNode(n.id, { width: NODE_W, height: h }))
  edges.forEach((e) => { try { g.setEdge(e.source, e.target) } catch {} })
  dagre.layout(g)
  return nodes.map((n) => {
    const p = g.node(n.id)
    return p ? { ...n, position: { x: p.x - NODE_W / 2, y: p.y - h / 2 } } : n
  })
}
