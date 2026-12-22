/**
 * The whole app on the real canvas (src/canvas, on @xyflow/react), read-only: every action a lane, every step drawn by the canvas's own
 * node components, the controls that act on the whole app along the top. The canvas is driven by the canvas store, which also holds a
 * person's own flow file (the flow editor); while this view is mounted it borrows the store with `_viewOnly` set, so nothing it puts there
 * is saved, and on leaving it puts the person's own flow back.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { ReactFlowProvider } from '@xyflow/react'
import { Canvas, type DesignHandlers } from '../../canvas/Canvas'
import { useCanvasStore } from '../../store'
import type { AppFacts } from '../../studio/app-facts'
import { designToGraph, splitStepId, NODE_W_STEP } from './design-graph'
import { laneAt } from './edit-ops'

type Stored = ReturnType<typeof useCanvasStore.getState>
const own = (s: Stored) => ({
  nodes: s.nodes, edges: s.edges, flowMeta: s.flowMeta, stateSchema: s.stateSchema, agents: s.agents, memoryStores: s.memoryStores,
  tools: s.tools, modelDefaults: s.modelDefaults, flowConfig: s.flowConfig, _nodeCounter: s._nodeCounter, lastModifiedAt: s.lastModifiedAt,
})

/** What the canvas asks the design to do. The design decides what is allowed, and answers by changing; the canvas redraws from the design. */
export interface AppEdits {
  /** The actions whose flow can be edited as a line of steps. */
  editable: ReadonlySet<string>
  onOpenStep: (action: string, node: string) => void
  /** A part was dropped on an action's lane, or on empty canvas (action undefined: the one chosen in the menu). */
  onAddPart: (action: string | undefined, partId: string, operation: string) => void
  /** A step was dragged: `centres` are the middles (left to right position) of the steps of its lane, the dragged one where it was let go. */
  onReorder: (action: string, node: string, centres: Record<string, number>) => void
  /** An arrow was drawn: `source` is a step id, or the lane's start (`null`). */
  onConnect: (action: string, source: string | null, target: string) => void
  onDelete: (action: string, node: string) => void
}

/** True on a phone-width screen. */
function useNarrow(): boolean {
  const query = '(max-width: 700px)'
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query).matches)
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const m = window.matchMedia(query)
    const on = (): void => setNarrow(m.matches)
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [])
  return narrow
}

export function WholeAppCanvas({ draft, map, failing, edits, problems }: { draft: unknown; map: AppFacts; failing: Record<string, string[]>; edits: AppEdits; /** What is wrong, by step (`action::node`). */ problems?: ReadonlyMap<string, string[]> }) {
  const narrow = useNarrow()
  const graph = useMemo(() => designToGraph(draft, map, failing, edits.editable, { stackControls: narrow, ...(problems ? { problems } : {}) }), [draft, map, failing, edits.editable, narrow, problems])
  const latest = useRef(graph)
  latest.current = graph
  const settle = (): void => { window.setTimeout(() => useCanvasStore.setState({ nodes: latest.current.nodes }), 0) }

  const handlers: DesignHandlers = {
    onOpenNode: (id) => { const s = splitStepId(id); if (s) edits.onOpenStep(s.action, s.node) },
    onDropPart: (raw, at) => {
      let part: { partId?: string; operation?: string }
      try { part = JSON.parse(raw) as typeof part } catch { return }
      if (!part.partId || !part.operation) return
      const lanes = latest.current.nodes.filter((n) => n.type === 'lane').map((n) => ({ id: String(n.data.action), x: n.position.x, y: n.position.y, w: Number((n.style as { width: number }).width), h: Number((n.style as { height: number }).height) }))
      edits.onAddPart(laneAt(lanes, at), part.partId, part.operation)
    },
    onDragStop: (node) => {
      const s = splitStepId(node.id)
      if (s) {
        const centres: Record<string, number> = {}
        for (const n of latest.current.nodes) if (n.parentId === `lane::${s.action}`) { const k = splitStepId(n.id); if (k) centres[k.node] = n.position.x + NODE_W_STEP / 2 }
        centres[s.node] = node.position.x + NODE_W_STEP / 2
        edits.onReorder(s.action, s.node, centres)
      }
      settle()
    },
    onConnectNodes: (source, target) => {
      const a = splitStepId(source), b = splitStepId(target)
      if (a && b && a.action === b.action) edits.onConnect(a.action, a.node, b.node)
      settle()
    },
    onDeleteNode: (id) => { const s = splitStepId(id); if (s) edits.onDelete(s.action, s.node) },
  }

  // borrow the store: keep the person's own flow, mark the store as showing a view, and give the flow back on leaving
  useEffect(() => {
    const before = own(useCanvasStore.getState())
    // no runtime is pinned while viewing: a pin saved from the flow editor would mark parts as missing in a runtime nobody chose here
    useCanvasStore.setState({ _viewOnly: true, flowMeta: { ...before.flowMeta, runtimeHints: {} } })
    return () => useCanvasStore.setState({ ...before, _viewOnly: false, selectedNodeId: null, isPanelOpen: false, selectedEdgeId: null, isEdgePanelOpen: false })
  }, [])

  useEffect(() => {
    useCanvasStore.setState({ nodes: graph.nodes, edges: graph.edges, selectedNodeId: null, isPanelOpen: false })
  }, [graph])

  return (
    <div className="whole-app" aria-label="The app on the canvas" role="region">
      {!graph.nodes.some((n) => n.type === 'lane') && (
        <p className="whole-app__empty" role="status">There is nothing to draw yet: this design has no actions. Open Settings to add one, or Build to describe an app.</p>
      )}
      <ReactFlowProvider>
        <Canvas design={handlers} />
      </ReactFlowProvider>
    </div>
  )
}
