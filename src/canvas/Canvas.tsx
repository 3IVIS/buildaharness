import { useCallback, useState, useEffect, useMemo, useRef } from 'react'
import {
  ReactFlow, Background, MiniMap, BackgroundVariant,
  useReactFlow, useNodesInitialized,
  type Node, type NodeMouseHandler, type EdgeMouseHandler,
} from '@xyflow/react'
import { useCanvasStore } from '../store'
import { nodeTypes } from './nodes'
import { edgeTypes } from './edges'
import { NODE_HEX } from './nodes/BaseNode'
import { RegionLayer } from './regions/RegionLayer'
import { CanvasToolbar } from '../components/CanvasToolbar'
import { CollabStatus } from '../collab/CollabStatus'
import { CollabCursors } from '../collab/CollabCursors'
import type { AnyNodeType } from '../spec/schema'

type FocusDepth = 1 | 2 | 'all'

// ── Focus mode ────────────────────────────────────────────────────────────
// Shift+click → BFS to `depth` from the clicked node. Nodes inside the
// neighborhood render at full opacity; nodes outside fade. Edges that
// CROSS the boundary (one endpoint inside, one outside) stay visible at
// ~35% so the user can see where the focused subgraph connects.

function useFocusMode(_nodes: Node[], edges: { source: string; target: string }[]) {
  const [focusId, setFocusId]   = useState<string | null>(null)
  const [depth, setDepth]       = useState<FocusDepth>(1)

  function toggle(id: string) {
    setFocusId((prev) => (prev === id ? null : id))
  }
  function clear() { setFocusId(null) }

  const focusedIds: Set<string> = useMemo(() => {
    const result = new Set<string>()
    if (!focusId) return result
    result.add(focusId)
    if (depth === 'all') {
      // Connected component (undirected reachability)
      const adj = new Map<string, Set<string>>()
      for (const e of edges) {
        if (!adj.has(e.source)) adj.set(e.source, new Set())
        if (!adj.has(e.target)) adj.set(e.target, new Set())
        adj.get(e.source)!.add(e.target)
        adj.get(e.target)!.add(e.source)
      }
      const stack = [focusId]
      while (stack.length) {
        const id = stack.pop()!
        for (const n of adj.get(id) ?? []) {
          if (!result.has(n)) { result.add(n); stack.push(n) }
        }
      }
    } else {
      // BFS up to `depth` hops
      let frontier = new Set([focusId])
      for (let d = 0; d < depth; d++) {
        const next = new Set<string>()
        for (const e of edges) {
          if (frontier.has(e.source) && !result.has(e.target)) next.add(e.target)
          if (frontier.has(e.target) && !result.has(e.source)) next.add(e.source)
        }
        for (const id of next) result.add(id)
        frontier = next
      }
    }
    return result
  }, [focusId, depth, edges])  // nodes deliberately omitted — BFS only reads edges

  return { focusId, focusedIds, depth, setDepth, toggle, clear }
}

// Desaturate a hex toward neutral gray for the minimap — full saturation at
// thumbnail scale reads as confetti, not as a navigational aid.
function desaturateForMinimap(hex: string): string {
  const r = parseInt(hex.slice(1, 3), 16)
  const g = parseInt(hex.slice(3, 5), 16)
  const b = parseInt(hex.slice(5, 7), 16)
  const luma = (r + g + b) / 3
  const blend = 0.55  // 0 = full gray, 1 = full color
  const mx = (c: number) => Math.round(c * blend + luma * (1 - blend))
  const h  = (n: number) => n.toString(16).padStart(2, '0')
  return `#${h(mx(r))}${h(mx(g))}${h(mx(b))}`
}

/**
 * `design` is for the whole-app view, where the canvas edits a design file, not a flow of its own: the boxes can be dragged, joined and
 * deleted only as the design allows (each box says so with its own draggable and connectable flags), those gestures call these handlers
 * instead of changing the canvas store, and a click on a box calls `onOpenNode`. Without it this is the flow editor's canvas, unchanged.
 */
export interface DesignHandlers {
  onOpenNode: (id: string) => void
  /** A part from the palette was dropped on the canvas, at this place (canvas coordinates). */
  onDropPart: (raw: string, at: { x: number; y: number }) => void
  /** A box was let go, where it now is. */
  onDragStop: (node: Node) => void
  /** An arrow was drawn from one box to another. */
  onConnectNodes: (source: string, target: string) => void
  /** Delete or Backspace was pressed with this box selected. */
  onDeleteNode: (id: string) => void
}

export function Canvas({ design }: { design?: DesignHandlers } = {}) {
  const readOnly = design !== undefined
  const {
    nodes, edges, onNodesChange, onEdgesChange, onConnect, selectedNodeId,
    selectNode, selectEdge, addNode, addAnnotation,
  } = useCanvasStore()

  const { focusId, focusedIds, depth, setDepth, toggle, clear } = useFocusMode(
    (nodes as Node[]).filter((n) => n.type !== 'annotation'), edges,
  )

  const onNodeClick: NodeMouseHandler = useCallback((e, node) => {
    if (e.shiftKey) {
      e.stopPropagation()
      toggle(node.id)
    } else if (readOnly) {
      selectNode(node.id)
      design.onOpenNode(node.id)
    } else {
      selectNode(node.id)
    }
  }, [selectNode, toggle, readOnly, design])

  const onEdgeClick: EdgeMouseHandler = useCallback((_e, edge) => selectEdge(edge.id), [selectEdge])

  const onPaneClick = useCallback(() => {
    selectNode(null)
    selectEdge(null)
    clear()
  }, [selectNode, selectEdge, clear])

  // Keyboard handlers — N to add annotation, Escape to exit focus mode
  useEffect(() => {
    function handler(e: KeyboardEvent) {
      const target = e.target as HTMLElement
      const inInput = target.tagName === 'INPUT' || target.tagName === 'TEXTAREA'

      // Escape clears focus mode first — before App.tsx gets to close a panel
      if (e.key === 'Escape' && focusId) {
        e.stopPropagation()
        clear()
        return
      }

      if (design && (e.key === 'Delete' || e.key === 'Backspace') && !inInput && selectedNodeId) {
        e.preventDefault()
        design.onDeleteNode(selectedNodeId)
        return
      }

      if (e.key === 'n' && !e.metaKey && !e.ctrlKey && !inInput && !readOnly) {
        addAnnotation({ x: 300 + Math.random() * 100, y: 200 + Math.random() * 100 })
      }
    }
    window.addEventListener('keydown', handler, { capture: true })
    return () => window.removeEventListener('keydown', handler, { capture: true })
  }, [addAnnotation, focusId, clear, readOnly, design, selectedNodeId])

  // Apply focus-mode opacity to nodes
  const displayNodes = focusId
    ? (nodes as Node[]).map((n) => ({
        ...n,
        style: {
          ...n.style,
          opacity: focusedIds.has(n.id) ? 1 : 0.18,
          transition: 'opacity 0.2s',
        },
      }))
    : (nodes as Node[])

  const displayEdges = focusId
    ? edges.map((e) => {
        const inSrc = focusedIds.has(e.source)
        const inTgt = focusedIds.has(e.target)
        const op = inSrc && inTgt ? 1 : (inSrc || inTgt) ? 0.35 : 0.08
        return {
          ...e,
          style: {
            ...e.style,
            opacity: op,
            transition: 'opacity 0.2s',
          },
        }
      })
    : edges

  return (
    <div className="canvas-area">
      {focusId && (
        <div className="focus-toolbar">
          <span className="focus-toolbar__label">focus · depth</span>
          {([1, 2, 'all'] as FocusDepth[]).map((d) => (
            <button
              key={String(d)}
              onClick={() => setDepth(d)}
              className={`focus-toolbar__btn${depth === d ? ' is-active' : ''}`}
            >
              {d === 'all' ? 'all' : String(d)}
            </button>
          ))}
          <span className="focus-toolbar__sep" />
          <button
            onClick={clear}
            className="focus-toolbar__btn focus-toolbar__close"
            title="Exit focus (Esc, or click canvas)"
          >
            ✕
          </button>
        </div>
      )}
      <ReactFlow
        nodes={displayNodes}
        edges={displayEdges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        deleteKeyCode={readOnly ? null : undefined}
        onNodeDragStop={design ? (_e, node) => design.onDragStop(node) : undefined}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={design ? (c) => { if (c.source && c.target) design.onConnectNodes(c.source, c.target) } : onConnect}
        onNodeClick={onNodeClick}
        onEdgeClick={onEdgeClick}
        onPaneClick={onPaneClick}
        fitView
        fitViewOptions={{ padding: readOnly ? 0.06 : 0.2 }}
        minZoom={0.2}
        maxZoom={2}
        defaultEdgeOptions={{
          type: 'direct',
          markerEnd: { type: 'arrowclosed', width: 12, height: 12, color: '#52526a' },
        }}
      >
        {/* DnDHandler must be inside <ReactFlow> so useReactFlow() has provider context.
            Fix: previously onDrop used raw clientX/Y which broke under zoom/pan.
            screenToFlowPosition() accounts for viewport transform correctly. */}
        <DnDHandler addNode={addNode} {...(design ? { onDropPart: design.onDropPart } : {})} />
        {readOnly && <PhoneFit />}

        {/* Regions render BELOW nodes inside the viewport */}
        <RegionLayer />

        <Background variant={BackgroundVariant.Dots} gap={24} size={1} color="var(--border)" />
        <MiniMap
          nodeColor={(n) => {
            const hex = NODE_HEX[n.type as AnyNodeType]
            return desaturateForMinimap(hex ?? '#52526a')
          }}
          maskColor="rgba(12,12,14,0.7)"
        />
        {/* §5 — bottom-center canvas controls + in-canvas ⌘F search */}
        <CanvasToolbar />
        {/* §collab — real-time collaboration UI (no-ops when VITE_COLLAB_SERVER_URL is unset) */}
        <CollabStatus />
        <CollabCursors />
      </ReactFlow>
    </div>
  )
}

// ── DnDHandler — lives INSIDE <ReactFlow> so useReactFlow() is in scope ──────
// Fix: Canvas previously calculated drop position with raw clientX/Y coordinates,
// which gave wrong results when the user had zoomed or panned the canvas.
// useReactFlow().screenToFlowPosition() applies the viewport transform correctly.
function DnDHandler({ addNode, onDropPart }: { addNode: (type: AnyNodeType, pos: { x: number; y: number }) => void; onDropPart?: (raw: string, at: { x: number; y: number }) => void }) {
  const { screenToFlowPosition } = useReactFlow()

  const onDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
  }, [])

  const onDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    if (e.dataTransfer.getData('application/buildaharness-part')) return // the listener on the canvas takes parts
    const type = e.dataTransfer.getData('application/buildaharness-node')
    if (!type) return
    // screenToFlowPosition converts screen px → flow coordinate space,
    // correctly handling zoom level and pan offset.
    const position = screenToFlowPosition({ x: e.clientX, y: e.clientY })
    addNode(type as AnyNodeType, position)
  }, [addNode, screenToFlowPosition])

  // A part dropped from the palette can land on a lane, which sits above the overlay below: listen on the whole canvas for those.
  const overlay = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const canvas = overlay.current?.closest('.react-flow')
    if (!onDropPart || !canvas) return
    const over = (e: Event): void => { if ((e as DragEvent).dataTransfer?.types.includes('application/buildaharness-part')) { e.preventDefault(); (e as DragEvent).dataTransfer!.dropEffect = 'copy' } }
    const drop = (e: Event): void => {
      const d = e as DragEvent
      const part = d.dataTransfer?.getData('application/buildaharness-part')
      if (!part) return
      e.preventDefault()
      onDropPart(part, screenToFlowPosition({ x: d.clientX, y: d.clientY }))
    }
    canvas.addEventListener('dragover', over)
    canvas.addEventListener('drop', drop)
    return () => { canvas.removeEventListener('dragover', over); canvas.removeEventListener('drop', drop) }
  }, [onDropPart, screenToFlowPosition])

  // Render an invisible overlay div that catches drag events across the full viewport
  return (
    <div
      ref={overlay}
      style={{ position: 'absolute', inset: 0, zIndex: 0, pointerEvents: 'all' }}
      onDragOver={onDragOver}
      onDrop={onDrop}
    />
  )
}

// ── PhoneFit — on a phone, fit the app to the screen's width and start at the top ──────────────────
// Fitting both the width and the height of a tall graph into a narrow screen shrinks it past reading. Start at a size that can be read (the
// whole width when that is big enough), align the top left, and let the person pan. Done once, when the boxes are first measured, so an edit does not move the view.
function PhoneFit() {
  const { setViewport, getNodes } = useReactFlow()
  const ready = useNodesInitialized()
  const done = useRef(false)
  useEffect(() => {
    if (!ready || done.current || window.innerWidth > 700) return
    const nodes = getNodes()
    if (nodes.length === 0) return
    let minX = Infinity, minY = Infinity, maxX = -Infinity
    for (const n of nodes) {
      const w = n.measured?.width ?? n.width ?? Number((n.style as { width?: number } | undefined)?.width ?? 0)
      minX = Math.min(minX, n.position.x); minY = Math.min(minY, n.position.y); maxX = Math.max(maxX, n.position.x + w)
    }
    // readable first: the whole width only if that is still big enough to read, else a size that can be read, panning for the rest
    const zoom = Math.min(1, Math.max(0.75, (window.innerWidth - 16) / Math.max(maxX - minX, 1)))
    done.current = true
    void setViewport({ x: 8 - minX * zoom, y: 8 - minY * zoom, zoom })
  }, [ready, getNodes, setViewport])
  return null
}
