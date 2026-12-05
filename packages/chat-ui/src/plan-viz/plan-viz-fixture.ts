import { planToSnapshot } from '@buildaharness/aielia'
import { sampleNineTaskPlan } from '@buildaharness/runtime'

/** The nine-task, every-status plan of the plan-visualization plan's Appendix C, as a viewer snapshot. */
export function appendixCPlan(): ReturnType<typeof planToSnapshot> {
  return planToSnapshot(sampleNineTaskPlan() as never)
}
