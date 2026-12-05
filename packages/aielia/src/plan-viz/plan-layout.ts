// The shared part (`@buildaharness/runtime`, parts/plan-viewer), bound to dagre (the app brings the graph engine).
import dagre from '@dagrejs/dagre'
import { layoutPlanWith, type VizNode } from '@buildaharness/runtime'

export { MAX_PLAN_NODES, MAX_PLAN_EDGES, BOX_HEIGHT, LABEL_FLOOR } from '@buildaharness/runtime'
export type { LayoutItem, EdgeChain, PlanLayout, LayoutFailure } from '@buildaharness/runtime'

export function layoutPlan(input: readonly VizNode[], labelMax: number): ReturnType<typeof layoutPlanWith> {
  return layoutPlanWith(dagre, input, labelMax)
}
