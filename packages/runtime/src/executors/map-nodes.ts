import type { Node } from '../spec/schema'
import type { FlowState } from '../state'
import type { ExecutionContext } from '../context'
import type { ExecutorOutput } from './index'
import { BudgetExceededError } from '../budget'
import { AbortedError, FlowExecutionError } from '../errors'
import { mapList } from '../map-list'
import { progressNodeEvent } from '../progress'
import { resolveValue } from '../template'

export type MappedItem = { status: 'ok'; outputs: Record<string, unknown> } | { status: 'error'; error: string }

const at = (value: unknown, path: string[]): unknown =>
  path.reduce<unknown>((v, key) => (v !== null && typeof v === 'object' ? (v as Record<string, unknown>)[key] : undefined), value)

/** `$.item…` and `$.steps.<id>…` are this item's; anything else is read from the state. */
function read(expr: string, item: unknown, steps: Record<string, unknown>, state: FlowState): unknown {
  const [, head, ...rest] = expr.split('.')
  if (expr.startsWith('$.item') && head === 'item') return at(item, rest)
  if (expr.startsWith('$.steps.')) return at(steps, rest)
  return resolveValue(expr, state)
}

export async function mapNodesExecutor(node: Node, state: FlowState, context: ExecutionContext): Promise<ExecutorOutput> {
  if (node.type !== 'map_nodes') throw new Error(`mapNodesExecutor called with node type "${node.type}"`)
  const host = context.nodes
  if (!host) throw new FlowExecutionError({ nodeId: node.id, message: `node "${node.id}": no node registry was supplied to this run` })

  context.eventBus.emit({ type: 'node:start', nodeId: node.id, nodeType: node.type })
  const start = Date.now()
  const items = resolveValue(node.over, state)
  if (!Array.isArray(items)) throw new FlowExecutionError({ nodeId: node.id, message: `node "${node.id}": ${node.over} is not a list` })

  const run = await mapList(
    items as unknown[],
    {
      concurrency: node.concurrency ?? 1,
      signal: context.signal,
      onItemError: 'continue',
      progress: {
        label: node.id,
        emit: (progress) => context.eventBus.emit({ type: 'node:event', nodeId: node.id, event: progressNodeEvent(progress) }),
      },
    },
    async (item) => {
      const outputs: Record<string, unknown> = {}
      for (const step of node.steps) {
        const input: Record<string, unknown> = {}
        for (const [field, expr] of Object.entries(step.input_map ?? {})) {
          const value = read(expr, item, outputs, state)
          if (value !== undefined) input[field] = value
        }
        outputs[step.id] = await host.run({
          nodeId: step.node_id,
          version: step.node_version,
          input,
          config: step.config ?? {},
          signal: context.signal,
          budget: context.budget,
          emit: (event) => context.eventBus.emit({ type: 'node:event', nodeId: `${node.id}/${step.id}`, event }),
        })
      }
      return outputs
    },
  )
  if (context.signal.aborted) throw new AbortedError({ nodeId: node.id })

  const results: MappedItem[] = run.outcomes.map((outcome) => {
    if (outcome.status === 'done') return { status: 'ok', outputs: outcome.value }
    const error = outcome.status === 'failed' ? outcome.error : undefined
    // a used-up budget stops the run: the remaining items did not fail on their own
    if (error instanceof BudgetExceededError) throw error
    return { status: 'error', error: error instanceof Error ? error.message : String(error ?? 'not run') }
  })
  context.eventBus.emit({ type: 'node:complete', nodeId: node.id, nodeType: node.type, durationMs: Date.now() - start })
  return { stateUpdate: { [node.output_key]: results } }
}
