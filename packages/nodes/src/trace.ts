// The trace of a node called directly, without a flow. A flow run traces its own nodes (the run's `trace` sink).
import { beginNodeTrace, BudgetMeter, describeInput, type TraceSink } from '@buildaharness/runtime'
import type { NodeEnv, NodeFunction } from './contract'

/** Calls a node and records one trace of it, whether it returns or throws. */
export async function runTraced<I, O, C>(node: NodeFunction<I, O, C>, input: I, env: NodeEnv<C>, sink: TraceSink): Promise<O> {
  const trace = beginNodeTrace({
    nodeId: node.spec.id,
    nodeType: 'registered_node',
    node: node.ref,
    // an input the node would refuse is still traced, with nothing to describe
    inputs: input !== null && typeof input === 'object' ? Object.entries(input).map(([name, value]) => describeInput(name, value)) : [],
  })
  const budget = new BudgetMeter({ scope: node.ref, parent: env.budget, onCall: trace.onCall })
  try {
    const output = await node(input, {
      ...env,
      budget,
      emit: (event) => {
        trace.event(event)
        env.emit?.(event)
      },
    })
    trace.finish(sink)
    return output
  } catch (error) {
    trace.finish(sink, { error, aborted: env.signal?.aborted })
    throw error
  }
}
