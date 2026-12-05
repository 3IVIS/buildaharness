import type { Node } from '../spec/schema'
import type { FlowState } from '../state'
import type { ExecutionContext } from '../context'
import type { ExecutorOutput } from './index'
import { FlowExecutionError } from '../errors'
import { resolveValue } from '../template'
import { mapOutput } from '../output-map'

export async function registeredNodeExecutor(node: Node, state: FlowState, context: ExecutionContext): Promise<ExecutorOutput> {
  if (node.type !== 'registered_node') throw new Error(`registeredNodeExecutor called with node type "${node.type}"`)
  if (!context.nodes) throw new FlowExecutionError({ nodeId: node.id, message: `node "${node.id}": no node registry was supplied to this run` })

  context.eventBus.emit({ type: 'node:start', nodeId: node.id, nodeType: node.type })
  const start = Date.now()

  const input: Record<string, unknown> = {}
  for (const [field, expr] of Object.entries(node.input_map ?? {})) {
    const value = resolveValue(expr, state)
    // an absent state key leaves the field out, so the node's schema decides whether that is allowed
    if (value !== undefined) input[field] = value
  }

  const output = await context.nodes.run({
    nodeId: node.node_id,
    version: node.node_version,
    input,
    config: node.config ?? {},
    signal: context.signal,
    budget: context.budget,
    emit: (event) => context.eventBus.emit({ type: 'node:event', nodeId: node.id, event }),
    onPhase: async (phase) => context.run?.setPhase(phase),
  })

  const stateUpdate = node.output_map ? mapOutput(output, node.output_map) : { [node.id]: output }
  context.eventBus.emit({ type: 'node:complete', nodeId: node.id, nodeType: node.type, durationMs: Date.now() - start })
  return { stateUpdate }
}
