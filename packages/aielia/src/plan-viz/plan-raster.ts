// The shared part (`@buildaharness/runtime`, parts/plan-viewer), bound to dagre (the app brings the graph engine).
import dagre from '@dagrejs/dagre'
import { renderPlanWith, type PlanRenderOptions, type VizNode } from '@buildaharness/runtime'

export { GLYPHS, ASCII_GLYPHS, toLines } from '@buildaharness/runtime'
export type { PlanRender, PlanRenderOptions, PlanRenderFailure } from '@buildaharness/runtime'

export function renderPlan(nodes: readonly VizNode[], opts: PlanRenderOptions = {}): ReturnType<typeof renderPlanWith> {
  return renderPlanWith(dagre, nodes, opts)
}
