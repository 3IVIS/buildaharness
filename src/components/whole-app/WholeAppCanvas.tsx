/**
 * The whole app on the real canvas (src/canvas, on @xyflow/react), read-only: every action a lane, every step drawn by the canvas's own
 * node components, the controls that act on the whole app along the top. The canvas is driven by the canvas store, which also holds a
 * person's own flow file (the flow editor); while this view is mounted it borrows the store with `_viewOnly` set, so nothing it puts there
 * is saved, and on leaving it puts the person's own flow back.
 */
import { useEffect, useMemo } from 'react'
import { ReactFlowProvider } from '@xyflow/react'
import { Canvas } from '../../canvas/Canvas'
import { useCanvasStore } from '../../store'
import type { AppMap } from '../../studio/app-map'
import { designToGraph, splitStepId } from './design-graph'

type Stored = ReturnType<typeof useCanvasStore.getState>
const own = (s: Stored) => ({
  nodes: s.nodes, edges: s.edges, flowMeta: s.flowMeta, stateSchema: s.stateSchema, agents: s.agents, memoryStores: s.memoryStores,
  tools: s.tools, modelDefaults: s.modelDefaults, flowConfig: s.flowConfig, _nodeCounter: s._nodeCounter, lastModifiedAt: s.lastModifiedAt,
})

export function WholeAppCanvas({ draft, map, failing, onOpenStep }: { draft: unknown; map: AppMap; failing: Record<string, string[]>; onOpenStep: (action: string, node: string) => void }) {
  const graph = useMemo(() => designToGraph(draft, map, failing), [draft, map, failing])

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
        <Canvas readOnly onOpenNode={(id) => { const s = splitStepId(id); if (s) onOpenStep(s.action, s.node) }} />
      </ReactFlowProvider>
    </div>
  )
}
