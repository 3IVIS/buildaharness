import type { Node } from '../spec/schema'
import type { FlowState } from '../state'
import type { ExecutionContext } from '../context'
import type { ExecutorOutput } from './index'
import { FlowExecutionError } from '../errors'
import { FlowRuntime } from '../runtime'
import { resolveValue } from '../template'
import { mapOutput } from '../output-map'

const MAX_SUBGRAPH_DEPTH = 16

export async function subgraphExecutor(node: Node, state: FlowState, context: ExecutionContext): Promise<ExecutorOutput> {
  if (node.type !== 'subgraph') throw new Error(`subgraphExecutor called with node type "${node.type}"`)

  context.eventBus.emit({ type: 'node:start', nodeId: node.id, nodeType: node.type })
  const start = Date.now()

  const nestedSpec = context.subgraphRegistry.get(node.flow_ref)
  if (!nestedSpec) {
    throw new FlowExecutionError({ nodeId: node.id, message: `subgraph node "${node.id}": flow_ref "${node.flow_ref}" not found in subgraphRegistry` })
  }

  // Build triggerData from parent state using input_map
  const triggerData: Record<string, unknown> = {}
  if (node.input_map) {
    for (const [childKey, parentExpr] of Object.entries(node.input_map)) {
      triggerData[childKey] = resolveValue(parentExpr, state)
    }
  }

  // Create a child context that shares LLMClient, ToolRegistry, memory adapters, eventBus, functions
  // but has independent branch results. HITL resolvers are shared, keyed by path ("sub/node"), so that the caller's
  // runtime can resume a breakpoint inside it. `run` carries on, so the nested run is part of this one.
  const childContext: ExecutionContext = {
    ...context,
    branchResults: new Map(),
    subgraphDepth: (context.subgraphDepth ?? 0) + 1,
  }

  // A flow_ref cycle (a flow that embeds itself) would otherwise recurse until the stack or memory runs out.
  const depth = (context.subgraphDepth ?? 0) + 1
  if (depth > MAX_SUBGRAPH_DEPTH) {
    throw new FlowExecutionError({ nodeId: node.id, message: `subgraph node "${node.id}": nesting deeper than ${MAX_SUBGRAPH_DEPTH} levels (flow_ref cycle?)` })
  }

  const nestedRuntime = new FlowRuntime()
  const nestedState = await nestedRuntime.execute(nestedSpec, triggerData, childContext)

  // Map nested output back to parent state using output_map
  const stateUpdate = node.output_map ? mapOutput(nestedState.toJSON(), node.output_map) : {}

  context.eventBus.emit({ type: 'node:complete', nodeId: node.id, nodeType: node.type, durationMs: Date.now() - start })

  return { stateUpdate }
}
