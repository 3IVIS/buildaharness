import type { BudgetMeter } from './budget'

// What the runtime needs to run `registered_node` flow nodes. The runtime does not know the nodes themselves: the
// layer above (@buildaharness/nodes) holds the registry and implements this.

export interface NodeEvent {
  type: 'progress' | 'output' | 'trace'
  data: unknown
}

export interface NodeCall {
  nodeId: string
  version: number
  input: Record<string, unknown>
  config: Record<string, unknown>
  signal: AbortSignal
  emit: (event: NodeEvent) => void
  /** The meter of this flow node under the run's; the node's own budget goes under it. */
  budget?: BudgetMeter
}

export interface NodeHost {
  /** What is wrong with how a flow wires its registered nodes, as readable sentences; empty when nothing is. */
  check(spec: unknown): string[]
  /** Runs one node. Approval, budget and failure behaviour are the node's own and applied here. */
  run(call: NodeCall): Promise<Record<string, unknown>>
}
