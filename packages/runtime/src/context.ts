import type { ILLMClient } from './llm-client'
import type { NodeHost } from './node-host'
import type { ToolPolicy } from './policy'
import type { FlowCheckpointing, Frame, NodePhase } from './checkpoint'
import type { BudgetLimits, BudgetMeter } from './budget'
import type { TraceSink } from './trace'
import type { FlowState } from './state'  // used in branchResults map type
import { EventBus } from './events'
import { type ToolDef, ToolRegistry } from './tools/registry'
import { BUILT_IN_TOOLS } from './tools/built-ins'
import { InMemoryAdapter } from './memory/in-memory'

export type { ToolDef }
export { ToolRegistry }

export interface RetryConfig {
  maxRetries: number
  retryOn: string[]
  delayBaseMs: number
}

export const DEFAULT_RETRY_CONFIG: RetryConfig = {
  maxRetries: 2,
  retryOn: ['network', '429'],
  delayBaseMs: 100,
}

export type FlowFunction = (state: Record<string, unknown>) => Record<string, unknown>
export type FunctionRegistry = Map<string, FlowFunction>

export type { MemoryAdapter } from './memory/adapter'
import type { MemoryAdapter } from './memory/adapter'

export interface HarnessMeta {
  process_concept_id: string | null
}

export interface ExecutionContext {
  readonly llmClient: ILLMClient
  readonly toolRegistry: ToolRegistry
  readonly memoryAdapters: Map<string, MemoryAdapter>
  readonly eventBus: EventBus
  readonly signal: AbortSignal
  readonly functions: FunctionRegistry
  readonly hitlResolvers: Map<string, (payload: unknown) => void>
  readonly branchResults: Map<string, FlowState[]>
  readonly retryConfig: RetryConfig
  readonly agents: Map<string, unknown>
  readonly subgraphRegistry: Map<string, unknown>
  readonly hitlPersistStore: MemoryAdapter
  readonly harnessMeta: HarnessMeta
  /**
   * What the harness canvas node types do (gather_evidence, update_world_model, ..., see executors/harness-nodes.ts):
   * 'stub' (the default) passes them through without touching the flow state; 'execute' runs the TypeScript node
   * functions of @buildaharness/harness on one harness state per run. An owner decision turns the default over.
   */
  readonly harnessNodes?: 'execute' | 'stub'
  /** harness_meta.input_key of the flow: where gather_evidence looks when the flow state has no tool_output. Default 'input'. */
  readonly harnessInputKey?: string
  /** Nesting level of the subgraph currently executing (0/absent at the top level); guards flow_ref cycles. */
  readonly subgraphDepth?: number
  /** Runs `registered_node` flow nodes; a flow that has one is refused without it. */
  readonly nodes?: NodeHost
  /** Makes the run durable: `FlowRuntime.resumeRun` can carry it on, also in another process. */
  readonly checkpoint?: FlowCheckpointing
  /**
   * What a breakpoint does: 'wait' (default) keeps the run in this process until `FlowRuntime.resume`; 'suspend' stores
   * it as paused and throws FlowPausedError, and needs a checkpoint.
   */
  readonly breakpoints?: 'wait' | 'suspend'
  /** Asked before a flow's tool calls; the surface's, and nothing in a flow changes it. */
  readonly toolPolicy?: ToolPolicy
  /** Set by FlowRuntime on the context it gives an executor; not for callers. */
  readonly run?: RunScope
  /** The run's budget; while a node runs, that node's own meter under it (see node-scope.ts). */
  readonly budget?: BudgetMeter
  /** Limits for single flow nodes, by node id. */
  readonly nodeLimits?: Record<string, BudgetLimits>
  /** Receives one trace per node run (trace.ts). Local: the surface decides where it is kept. */
  readonly trace?: TraceSink
}

export interface RunScope {
  /** The frame whose `next` node is being run. */
  frame: Frame
  /** Ids of the subgraph nodes this run is inside, each followed by '/'. */
  prefix: string
  save(): Promise<void>
  setPhase(phase: NodePhase): Promise<void>
}

export function createExecutionContext(opts: {
  llmClient: ILLMClient
  toolRegistry?: ToolRegistry
  memoryAdapters?: Map<string, MemoryAdapter>
  eventBus?: EventBus
  abortController?: AbortController
  functions?: FunctionRegistry
  retryConfig?: Partial<RetryConfig>
  agents?: Map<string, unknown>
  subgraphRegistry?: Map<string, unknown>
  hitlPersistStore?: MemoryAdapter
  harnessMeta?: Partial<HarnessMeta>
  harnessNodes?: 'execute' | 'stub'
  harnessInputKey?: string
  nodes?: NodeHost
  checkpoint?: FlowCheckpointing
  breakpoints?: 'wait' | 'suspend'
  toolPolicy?: ToolPolicy
  budget?: BudgetMeter
  nodeLimits?: Record<string, BudgetLimits>
  trace?: TraceSink
}): ExecutionContext & { abortController: AbortController } {
  const abortController = opts.abortController ?? new AbortController()
  const retryConfig: RetryConfig = {
    ...DEFAULT_RETRY_CONFIG,
    ...opts.retryConfig,
  }
  const toolRegistry = opts.toolRegistry ?? new ToolRegistry()
  // Register built-in tools if not already registered by the caller
  for (const tool of BUILT_IN_TOOLS) {
    if (!toolRegistry.get(tool.name)) {
      toolRegistry.register(tool.name, tool)
    }
  }
  return {
    llmClient: opts.llmClient,
    toolRegistry,
    memoryAdapters: opts.memoryAdapters ?? new Map(),
    eventBus: opts.eventBus ?? new EventBus(),
    signal: abortController.signal,
    functions: opts.functions ?? new Map(),
    hitlResolvers: new Map(),
    branchResults: new Map(),
    retryConfig,
    abortController,
    agents: opts.agents ?? new Map(),
    subgraphRegistry: opts.subgraphRegistry ?? new Map(),
    hitlPersistStore: opts.hitlPersistStore ?? new InMemoryAdapter({ scope: 'global', namespace: '__hitl__' }),
    harnessMeta: { process_concept_id: null, ...opts.harnessMeta },
    harnessNodes: opts.harnessNodes,
    harnessInputKey: opts.harnessInputKey,
    nodes: opts.nodes,
    checkpoint: opts.checkpoint,
    breakpoints: opts.breakpoints,
    toolPolicy: opts.toolPolicy,
    budget: opts.budget,
    nodeLimits: opts.nodeLimits,
    trace: opts.trace,
  }
}
