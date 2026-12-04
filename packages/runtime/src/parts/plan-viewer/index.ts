// The plan viewer core: everything a surface needs to draw and walk a plan as a graph, as pure functions. The Ink pane and the React drawer
// render what these return; nothing here touches a terminal, a DOM or the filesystem. The layered-graph engine (`@dagrejs/dagre`) is passed
// in (`GraphLayoutEngine`), so the part has no dependency of its own. Test kit: `@buildaharness/runtime/plan-viewer/testkit`.
import { layoutPlanWith, type GraphLayoutEngine } from './plan-layout'
import { renderPlanWith, type PlanRenderOptions } from './plan-raster'
import type { VizNode } from './types'

export { VIZ_STATUSES } from './types'
export type { VizStatus, VizNode, Box, Edge, RenderResult } from './types'
export { normalizePlanNodes } from './normalize'
export type { NormalizedNodes } from './normalize'
export { MAX_PLAN_NODES, MAX_PLAN_EDGES, BOX_HEIGHT, LABEL_FLOOR, layoutPlanWith } from './plan-layout'
export type { GraphLayoutEngine, LayoutItem, EdgeChain, PlanLayout, LayoutFailure } from './plan-layout'
export { GLYPHS, ASCII_GLYPHS, toLines, renderPlanWith } from './plan-raster'
export type { PlanRender, PlanRenderOptions, PlanRenderFailure } from './plan-raster'
export { navModelFrom, planNavigator } from './plan-nav'
export type { NavKey, NavModel, NavState, Navigator } from './plan-nav'
export { incidentEdges, highlightCells } from './plan-routes'
export { planToSnapshot } from './plan-snapshot'
export type { PlanSnapshot, PlanSnapshotResult, PlanSnapshotOptions, SnapshotNode, PlanTaskStatus, SourceTask, PlanSource, GoalThreadSource, GoalGraphSource } from './plan-snapshot'
export { followSelection, scrollIndicators } from './plan-viewport'
export type { Viewport } from './plan-viewport'
export { cellWidth, displayWidth, toCells, toGrid, WIDE_TAIL, sanitizeLabel, fitLabel } from './plan-width'
export { planDetailLines } from './plan-detail-lines'

/** The layout and the drawing bound to one graph engine: `createPlanViewer(dagre)`. */
export function createPlanViewer(engine: GraphLayoutEngine): {
  layoutPlan: (input: readonly VizNode[], labelMax: number) => ReturnType<typeof layoutPlanWith>
  renderPlan: (nodes: readonly VizNode[], opts?: PlanRenderOptions) => ReturnType<typeof renderPlanWith>
} {
  return {
    layoutPlan: (input, labelMax) => layoutPlanWith(engine, input, labelMax),
    renderPlan: (nodes, opts = {}) => renderPlanWith(engine, nodes, opts),
  }
}
