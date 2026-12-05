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
  /** Told before a person is asked and before the node's own code starts; what follows waits for it (durable runs). */
  onPhase?: (phase: 'awaiting_approval' | 'running') => Promise<void>
  /** The meter of this flow node under the run's; the node's own budget goes under it. */
  budget?: BudgetMeter
}

export interface NodeDescription {
  /** Changes when the node's declaration does. */
  fingerprint: string
  /** Running it again after an interruption does no harm. */
  rerunSafe: boolean
}

export interface NodeHost {
  /** What is wrong with how a flow wires its registered nodes, as readable sentences; empty when nothing is. */
  check(spec: unknown): string[]
  /** Runs one node. Approval, budget and failure behaviour are the node's own and applied here. */
  run(call: NodeCall): Promise<Record<string, unknown>>
  /** Needed for durable runs. */
  describe?(nodeId: string, version: number): NodeDescription | undefined
  /** True when `run` calls `onPhase`; without it a node counts as started as soon as it is called. */
  readonly reportsPhases?: boolean
}
