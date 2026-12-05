// @buildaharness/runtime's view of the FlowSpec schema. The definition is spec/define.ts (@buildaharness/flow-spec); this only picks the
// v0.2 flow, without harness nodes, under the names this package has always used.
import { z } from 'zod'
import { CoreFlowSpec, parseCoreFlowSpec, CURRENT_SPEC_VERSION, type Node } from '@buildaharness/flow-spec/editor'

export * from '@buildaharness/flow-spec/editor'

export const FlowSpec = CoreFlowSpec
export type FlowSpec = z.infer<typeof CoreFlowSpec>
export type AnyNode = Node
export const parseFlowSpec = parseCoreFlowSpec

export function assertFlowSpec(raw: unknown): FlowSpec {
  return CoreFlowSpec.parse(raw)
}

/** Fills in a missing spec_version before parsing. */
export function parseFlowSpecLenient(raw: unknown): ReturnType<typeof CoreFlowSpec.safeParse> {
  if (raw !== null && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>
    if (!obj['spec_version']) obj['spec_version'] = CURRENT_SPEC_VERSION
  }
  return CoreFlowSpec.safeParse(raw)
}
