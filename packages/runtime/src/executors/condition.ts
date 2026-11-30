import type { Node, Condition } from '../spec/schema'
import type { FlowState } from '../state'
import type { ExecutionContext } from '../context'
import type { ExecutorOutput } from './index'
import { evaluateExpr } from '../expr'

/** The target of the first branch whose condition holds, or the default. Condition nodes and conditional edges alike. */
export function chooseTarget(
  branches: { condition: Condition; target?: string; to?: string }[],
  defaultTarget: string,
  state: FlowState,
  context: ExecutionContext,
): string {
  const stateData = state.toJSON()
  for (const branch of branches) {
    const cond = branch.condition
    let matched = false

    if (cond.type === 'expr' && cond.expr) {
      matched = evaluateExpr(cond.expr, stateData)
    } else if (cond.type === 'fn_ref' && cond.fn_ref) {
      const fn = context.functions.get(cond.fn_ref)
      if (fn) {
        matched = Boolean(fn(stateData))
      }
    }

    if (matched) return (branch.to ?? branch.target)!
  }
  return defaultTarget
}

export async function conditionExecutor(
  node: Node,
  state: FlowState,
  context: ExecutionContext,
): Promise<ExecutorOutput> {
  if (node.type !== 'condition') throw new Error(`conditionExecutor called with node type "${node.type}"`)

  context.eventBus.emit({ type: 'node:start', nodeId: node.id, nodeType: node.type })
  const start = Date.now()

  const routeToNodeId = chooseTarget(node.branches, node.default_target, state, context)

  context.eventBus.emit({ type: 'node:complete', nodeId: node.id, nodeType: node.type, durationMs: Date.now() - start })

  return { stateUpdate: {}, routeToNodeId }
}
