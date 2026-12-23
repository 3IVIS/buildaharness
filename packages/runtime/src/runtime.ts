import { assertRuntimeFlowSpec } from './spec/schema'
import type { RuntimeFlowSpec, FlowSpec, Node } from './spec/schema'
import { FlowGraph } from './graph'
import { FlowState } from './state'
import { chooseTarget } from './executors/condition'
import type { ExecutionContext, RunScope } from './context'
import { getExecutor, _stubExecutor } from './executors/index'
import type { ExecutorOutput } from './executors/index'
import {
  FlowExecutionError,
  NodeExecutionError,
  UnknownNodeTypeError,
  AbortedError,
} from './errors'
import { InMemoryAdapter } from './memory/in-memory'
import { runNodeInScope } from './node-scope'
import {
  Recorder,
  FlowResumeError,
  FlowInterruptedError,
  FlowPausedError,
  canonical,
  framesInProgress,
  type FlowCheckpointing,
  type FlowFingerprint,
  type Frame,
  type InterruptedDecision,
  type InterruptedNode,
  type NodePhase,
  type PausedBreakpoint,
} from './checkpoint'
import { validateResumePayload } from './executors/hitl-breakpoint'

// As the exports: a step of a loop that never leaves is stopped.
export const MAX_RUNS_OF_A_STEP = 25

export class FlowRuntime {
  _activeContext: ExecutionContext | null = null

  /** Initialize memory stores from FlowSpec.memory_stores, skipping pre-registered adapters. */
  private _initMemoryStores(spec: FlowSpec | RuntimeFlowSpec, context: ExecutionContext): void {
    const stores = spec.memory_stores ?? {}
    for (const [storeId, storeDef] of Object.entries(stores)) {
      // Caller-registered adapters always win
      if (context.memoryAdapters.has(storeId)) continue

      const backend = storeDef.backend ?? 'in_memory'
      if (backend === 'in_memory' || !storeDef.connection_env) {
        const adapter = new InMemoryAdapter({
          scope: storeDef.scope ?? 'thread',
          namespace: storeDef.namespace ?? storeId,
        })
        context.memoryAdapters.set(storeId, adapter)
      } else {
        console.warn(
          `FlowRuntime: memory store "${storeId}" backend "${backend}" requires connection env "${storeDef.connection_env}" — skipping auto-init`,
        )
      }
    }
  }

  /** Refuses a mis-wired flow before any of its nodes runs. */
  private _checkRegisteredNodes(spec: RuntimeFlowSpec, context: ExecutionContext): void {
    const first = spec.nodes.find((n) => registeredRefs(n as unknown as AnyNode).length > 0)
    if (!first) return
    const problems = context.nodes ? context.nodes.check(spec) : ['it uses registered nodes, but no node registry was supplied to this run']
    if (problems.length) {
      throw new FlowExecutionError({ nodeId: first.id, message: `Flow "${spec.id}" is mis-wired:\n- ${problems.join('\n- ')}` })
    }
  }

  resume(nodeId: string, payload: unknown): void {
    const resolver = this._activeContext?.hitlResolvers.get(nodeId)
    if (!resolver) {
      throw new FlowExecutionError({ nodeId, message: `No active HITL pause for node "${nodeId}"` })
    }
    resolver(payload)
  }

  async execute(
    flowSpec: unknown,
    triggerData: Record<string, unknown>,
    context: ExecutionContext,
  ): Promise<FlowState> {
    // Inside a subgraph node: this run is part of the one that holds the node.
    if (context.run) return this._executeNested(flowSpec, triggerData, context, context.run)

    if (context.breakpoints === 'suspend' && !context.checkpoint) throw new FlowResumeError('Suspending at breakpoints needs a context with a checkpoint')
    const release = context.checkpoint ? await claim(context.checkpoint) : undefined
    try {
      if (context.checkpoint) this._checkDurable(flowSpec, context)
      const { spec, graph } = this._prepare(flowSpec, context)
      const root = this._newFrame(spec, graph, triggerData)
      const recorder = context.checkpoint
        ? await Recorder.create(
            context.checkpoint,
            {
              version: 1,
              runId: context.checkpoint.runId,
              flowId: spec.id,
              fingerprint: this._fingerprint(flowSpec, context),
              status: 'running',
              processConceptId: context.harnessMeta.process_concept_id,
            },
            root,
          )
        : undefined
      return await this._drive({ spec, graph, context, recorder, prefix: '', runs: (root.runs ??= {}) }, root)
    } finally {
      await release?.()
    }
  }

  /**
   * Carries on the run stored under `context.checkpoint`, with the same flow and node versions it started with. Pending
   * approvals and breakpoints are asked again. A node that was interrupted while it may have been having its effects is
   * not run again unless `interrupted` says so. `answers` answers breakpoints by path; one left unanswered is asked
   * again. Which state the answer was given for is the caller's to check.
   */
  async resumeRun(
    flowSpec: unknown,
    context: ExecutionContext,
    options: { interrupted?: Record<string, InterruptedDecision>; answers?: Record<string, unknown> } = {},
  ): Promise<FlowState> {
    const checkpoint = context.checkpoint
    if (!checkpoint) throw new FlowResumeError('resumeRun needs a context with a checkpoint')
    const release = await claim(checkpoint)
    try {
      this._checkDurable(flowSpec, context)
      const { spec, graph } = this._prepare(flowSpec, context)
      const recorder = await Recorder.open(checkpoint, spec.state_schema)
      const { record, root } = recorder
      const changed = changes(record.fingerprint, this._fingerprint(flowSpec, context))
      if (record.flowId !== spec.id || changed.length) {
        throw new FlowResumeError(
          `Run "${record.runId}" was started on something else, so it is not carried on: ${changed.join(', ') || `flow "${record.flowId}"`} changed`,
        )
      }
      if (record.status === 'completed') return this._result(spec, root)
      if (record.budget) context.budget?.restore(record.budget)
      this._decide(spec, root, context, options.interrupted ?? {}, options.answers ?? {})
      ;(context.harnessMeta as { process_concept_id: string | null }).process_concept_id = record.processConceptId
      record.status = 'running'
      delete record.error
      delete record.paused
      return await this._drive({ spec, graph, context, recorder, prefix: '', runs: (root.runs ??= {}) }, root)
    } finally {
      await release()
    }
  }

  // ---------------------------------------------------------------------------
  // Setting a run up
  // ---------------------------------------------------------------------------

  private _prepare(flowSpec: unknown, context: ExecutionContext): { spec: RuntimeFlowSpec; graph: FlowGraph } {
    // Throws immediately on invalid spec or unsupported spec_version.
    // assertRuntimeFlowSpec accepts harness/observability node types as stubs.
    const spec: RuntimeFlowSpec = assertRuntimeFlowSpec(flowSpec)

    this._checkRegisteredNodes(spec, context)

    // Initialize memory stores from spec (caller-registered adapters take precedence)
    this._initMemoryStores(spec, context)

    // Populate agents from FlowSpec (executor needs them via context.agents)
    for (const agent of spec.agents ?? []) {
      if (!context.agents.has(agent.id)) {
        (context.agents as Map<string, unknown>).set(agent.id, agent)
      }
    }

    // Loops need a condition that can leave them; harness-enabled flows are taken as they are.
    const harnessEnabled = (spec.harness_meta as Record<string, unknown> | undefined)?.['enabled'] === true
    const graph = new FlowGraph(spec.nodes as unknown as Node[], spec.edges, { allowCycles: harnessEnabled })
    return { spec, graph }
  }

  private _newFrame(spec: RuntimeFlowSpec, graph: FlowGraph, triggerData: Record<string, unknown>): Frame {
    const state = new FlowState(spec.state_schema)
    // Store trigger data in state so InputExecutor can read it
    state.patch({ __triggerData__: triggerData })

    const roots = graph.roots()
    if (roots.length === 0) {
      throw new FlowExecutionError({ nodeId: 'graph', message: 'FlowSpec has no root node' })
    }
    return { next: roots[0]!, state }
  }

  /** The flow and every flow it embeds, as given. */
  private _flowTree(flowSpec: unknown, context: ExecutionContext): { flow: unknown; subflows: Map<string, unknown> } {
    const subflows = new Map<string, unknown>()
    const visit = (spec: unknown) => {
      for (const node of nodesOf(spec)) {
        if (node.type !== 'subgraph') continue
        const ref = node.flow_ref as string
        const nested = context.subgraphRegistry.get(ref)
        if (nested === undefined || subflows.has(ref)) continue
        subflows.set(ref, nested)
        visit(nested)
      }
    }
    visit(flowSpec)
    return { flow: flowSpec, subflows }
  }

  /** Refuses, before anything runs, a flow whose run could not be carried on. */
  private _checkDurable(flowSpec: unknown, context: ExecutionContext): void {
    const { flow, subflows } = this._flowTree(flowSpec, context)
    for (const spec of [flow, ...subflows.values()]) {
      const stores = (spec as { memory_stores?: Record<string, { backend?: string; connection_env?: string }> }).memory_stores ?? {}
      for (const [storeId, store] of Object.entries(stores)) {
        // a store this runtime would make itself is gone with the process; one supplied by the caller is their choice
        if (!context.memoryAdapters.has(storeId) && ((store.backend ?? 'in_memory') === 'in_memory' || !store.connection_env)) {
          throw new FlowResumeError(
            `A durable run cannot keep memory store "${storeId}": it would be held in memory and lost on resume. Supply a persistent adapter for it in memoryAdapters.`,
          )
        }
      }
      const registered = nodesOf(spec).find((node) => registeredRefs(node).length > 0)
      if (registered && context.nodes && !context.nodes.describe) {
        throw new FlowResumeError('A durable run needs a node host that can describe its nodes', registered.id)
      }
    }
  }

  private _fingerprint(flowSpec: unknown, context: ExecutionContext): FlowFingerprint {
    const { flow, subflows } = this._flowTree(flowSpec, context)
    const nodes: Record<string, string> = {}
    for (const spec of [flow, ...subflows.values()]) {
      for (const node of nodesOf(spec)) {
        for (const [id, version] of registeredRefs(node)) nodes[`${id}@${version}`] = context.nodes?.describe?.(id, version)?.fingerprint ?? ''
      }
    }
    return {
      flow: canonical(flow),
      subflows: Object.fromEntries([...subflows].map(([ref, spec]) => [ref, canonical(spec)])),
      nodes,
    }
  }

  private _rerunSafe(node: { type: string; [key: string]: unknown }, context: ExecutionContext): boolean {
    if (getExecutor(node.type) === _stubExecutor) return true
    switch (node.type) {
      case 'input':
      case 'output':
      case 'condition':
      case 'parallel_fork':
      case 'parallel_join':
      case 'llm_call':
      case 'agent_debate':
      case 'memory_read':
      case 'hitl_breakpoint':
      case 'process_concept':
      case 'subgraph':
        return true
      case 'transform':
        return node.mode !== 'fn_ref'
      case 'agent_role': {
        const agent = context.agents.get((node.config as { agent_ref: string }).agent_ref) as { tools?: unknown[] } | undefined
        return !agent?.tools?.length
      }
      case 'registered_node':
      case 'map_nodes':
        return registeredRefs(node).every(([id, version]) => context.nodes?.describe?.(id, version)?.rerunSafe === true)
      default:
        return false
    }
  }

  /** Throws unless the caller has decided about every interrupted node that is not safe to run again. */
  private _decide(spec: RuntimeFlowSpec, root: Frame, context: ExecutionContext, decisions: Record<string, InterruptedDecision>, answers: Record<string, unknown>): void {
    const specAt = (prefix: string): unknown => {
      let current: unknown = spec
      for (const id of prefix.split('/').filter(Boolean)) {
        current = context.subgraphRegistry.get(nodesOf(current).find((n) => n.id === id)?.flow_ref as string)
      }
      return current
    }
    const undecided: InterruptedNode[] = []
    const used = new Set<string>()
    const answered = new Set<string>()
    for (const { path, prefix, frame } of framesInProgress(root)) {
      const node = nodesOf(specAt(prefix)).find((n) => n.id === frame.next)
      if (node?.type === 'hitl_breakpoint' && Object.prototype.hasOwnProperty.call(answers, path)) {
        // refused here, before anything runs or is stored
        validateResumePayload(answers[path], (node.resume_schema ?? {}) as object, path)
        frame.answer = { payload: answers[path] }
        answered.add(path)
      }
      if (!node || !frame.at!.ran || this._rerunSafe(node, context)) continue
      const decision = decisions[path]
      if (!decision) undecided.push({ path, phase: frame.at!.phase, since: frame.at!.since })
      else {
        frame.decision = decision
        used.add(path)
      }
    }
    const stray = Object.keys(decisions).filter((path) => !used.has(path))
    if (stray.length) throw new FlowResumeError(`No node is waiting for a decision at "${stray.join('", "')}"`, stray[0])
    const unasked = Object.keys(answers).filter((path) => !answered.has(path))
    if (unasked.length) throw new FlowResumeError(`No breakpoint is waiting for an answer at "${unasked.join('", "')}"`, unasked[0])
    if (undecided.length) throw new FlowInterruptedError(undecided)
  }

  // ---------------------------------------------------------------------------
  // Walking the graph
  // ---------------------------------------------------------------------------

  private async _drive(walk: Walk, root: Frame): Promise<FlowState> {
    const { context, recorder, spec } = walk
    this._activeContext = context
    try {
      await this._walk(walk, root, false)
      if (recorder) {
        recorder.record.status = 'completed'
        await this._save(walk)
      }
      return this._result(spec, root)
    } catch (error) {
      if (recorder) {
        if (error instanceof FlowPausedError) {
          recorder.record.status = 'paused'
          recorder.record.paused = error.paused
          // a resume must find the pause stored, so a failure to store it is the run's failure
          await this._save(walk)
          throw error
        }
        recorder.record.status = 'failed'
        recorder.record.error = describeError(error)
        // the node stays marked as it was; a failure to store this must not hide the failure itself
        await this._save(walk).catch(() => {})
      }
      throw error
    } finally {
      recorder?.close()
      this._activeContext = null
    }
  }

  private async _executeNested(flowSpec: unknown, triggerData: Record<string, unknown>, context: ExecutionContext, outer: RunScope): Promise<FlowState> {
    const { spec, graph } = this._prepare(flowSpec, context)
    const holder = outer.frame
    const prefix = `${outer.prefix}${holder.next}/`
    const frame = (holder.sub ??= this._newFrame(spec, graph, triggerData))
    this._activeContext = context
    try {
      if (!frame.done) await this._walk({ spec, graph, context: { ...context, run: undefined }, save: outer.save, prefix, runs: (frame.runs ??= {}) }, frame, false)
      return this._result(spec, frame)
    } finally {
      this._activeContext = null
    }
  }

  private _result(spec: RuntimeFlowSpec, frame: Frame): FlowState {
    // Remove internal trigger data from final state
    const finalData = frame.state.toJSON()
    delete finalData['__triggerData__']
    return FlowState.fromJSON(finalData, spec.state_schema)
  }

  private async _save(walk: Walk): Promise<void> {
    if (walk.save) return walk.save()
    if (!walk.recorder) return
    walk.recorder.record.processConceptId = walk.context.harnessMeta.process_concept_id
    const spent = walk.context.budget?.toJSON()
    if (spent) walk.recorder.record.budget = spent
    await walk.recorder.save()
  }

  /** Runs the nodes of one frame, up to its end; a branch ends at the join where it meets the others. */
  private async _walk(walk: Walk, frame: Frame, inBranch: boolean): Promise<void> {
    const { graph, context, prefix } = walk
    const save = () => this._save(walk)

    while (frame.next !== null) {
      const nodeId = frame.next
      if (context.signal.aborted) {
        throw new AbortedError({ nodeId })
      }

      const node = graph.getNode(nodeId)
      if (!node) {
        throw new FlowExecutionError({ nodeId, message: `Node "${nodeId}" not found in graph` })
      }

      // Stop when a branch hits a join node — do NOT execute it; the parent frame handles it
      if (inBranch && node.type === 'parallel_join' && !frame.joinInputs) return

      // Validate executor exists before attempting to run (gives clearer error)
      if (!getExecutor(node.type)) {
        throw new UnknownNodeTypeError({ nodeId: node.id, nodeType: node.type })
      }

      const decision = frame.decision
      delete frame.decision
      let result: ExecutorOutput = { stateUpdate: {} }
      if (decision?.action === 'completed') {
        result = { stateUpdate: decision.stateUpdate ?? {} }
      } else if (!(node.type === 'parallel_fork' && frame.branches)) {
        // a node found already entered (a resumed run) was counted then
        if (!frame.at) {
          const runs = walk.runs[nodeId] ?? 0
          if (runs >= MAX_RUNS_OF_A_STEP) {
            throw new FlowExecutionError({ nodeId, message: `step "${nodeId}" ran ${MAX_RUNS_OF_A_STEP} times: the flow loops without end` })
          }
          walk.runs[nodeId] = runs + 1
        }
        const since = frame.at?.since ?? Date.now()
        const firstPhase: NodePhase =
          node.type === 'hitl_breakpoint'
            ? 'awaiting_approval'
            : // these say when their work begins
              node.type === 'subgraph' || node.type === 'tool_invoke' || (node.type === 'registered_node' && context.nodes?.reportsPhases)
              ? 'starting'
              : 'running'
        const mark = (phase: NodePhase) => {
          frame.at = { phase, since, ran: frame.at?.ran || phase === 'running' }
        }
        mark(firstPhase)
        // stored before the node runs: a process that dies in it leaves word that it had started
        await save()
        if (frame.joinInputs) {
          context.branchResults.set(nodeId, frame.joinInputs.map((data) => FlowState.fromJSON(data, walk.spec.state_schema)))
        }
        const run: RunScope = {
          frame,
          prefix,
          save,
          setPhase: async (phase) => {
            mark(phase)
            await save()
          },
        }
        result = await this._runNodeWithRetry(node, frame.state, { ...context, run })
      }
      frame.state.patch(result.stateUpdate)

      if (node.type === 'parallel_fork') {
        // FlowRuntime handles the actual branching — executor just emits events
        const { targets } = node as unknown as { targets: string[] }
        delete frame.at
        frame.branches ??= targets.map((target) => ({ next: target, state: frame.state.snapshot() }))
        await save()
        const joinNodeId = await this._runBranches(walk, targets, frame.branches)
        // After returning from branches, immediately execute the join node
        frame.joinInputs = frame.branches.map((branch) => branch.state.toJSON())
        delete frame.branches
        frame.next = joinNodeId
        await save()
        continue
      }

      delete frame.at
      delete frame.sub
      delete frame.joinInputs

      if (node.type === 'output' && !inBranch) {
        frame.done = true
        await save()
        return
      }

      // Determine next node
      const conditional = graph.conditionalEdge(nodeId)
      if (result.routeToNodeId != null) {
        frame.next = result.routeToNodeId
      } else if (conditional) {
        frame.next = chooseTarget(conditional.branches, conditional.default_target, frame.state, context)
      } else {
        const successors = graph.successors(nodeId)
        frame.next = successors.length > 0 ? successors[0]! : null
      }
      await save()
    }
  }

  // ---------------------------------------------------------------------------
  // Node execution with retry + exponential backoff
  // ---------------------------------------------------------------------------

  async _runNodeWithRetry(
    node: { id: string; type: string; [key: string]: unknown },
    state: FlowState,
    context: ExecutionContext,
  ): Promise<ExecutorOutput & { retryCount: number }> {
    // one scope (budget and trace) per node run, whatever the number of attempts
    return runNodeInScope(node, state, context, (scoped) => this._attemptNode(node, state, scoped))
  }

  async _attemptNode(
    node: { id: string; type: string; [key: string]: unknown },
    state: FlowState,
    context: ExecutionContext,
  ): Promise<ExecutorOutput & { retryCount: number }> {
    const executor = getExecutor(node.type)
    if (!executor) {
      throw new UnknownNodeTypeError({ nodeId: node.id, nodeType: node.type })
    }

    const { retryOn, delayBaseMs } = context.retryConfig
    // A registered node may have effects: running it again is not the runtime's call. The same goes for a subgraph,
    // which may hold one; the nodes inside it have their own retries.
    const maxRetries = node.type === 'registered_node' || node.type === 'map_nodes' || node.type === 'subgraph' ? 0 : context.retryConfig.maxRetries
    let attempt = 0

    while (true) {
      try {
        // Cast to Node: standard nodes are strictly typed; harness stubs are
        // handled by _stubExecutor which only accesses node.id and node.type.
        const result = await executor(node as unknown as Node, state, context)
        return { ...result, retryCount: attempt }
      } catch (err) {
        // Check retryability BEFORE wrapping so raw TypeError (network error) is visible
        if (attempt < maxRetries && this._shouldRetry(err, retryOn)) {
          attempt++
          const delay = delayBaseMs * Math.pow(2, attempt - 1)
          if (delay > 0) {
            await new Promise(resolve => setTimeout(resolve, delay))
          }
          continue
        }
        // Not retrying — emit error event and re-throw (wrapping if not already FlowExecutionError)
        if (err instanceof FlowPausedError) throw err
        if (err instanceof FlowExecutionError) {
          context.eventBus.emit({ type: 'node:error', nodeId: node.id, error: err })
          throw err
        }
        const wrapped = new NodeExecutionError({ nodeId: node.id, cause: err })
        context.eventBus.emit({ type: 'node:error', nodeId: node.id, error: wrapped })
        throw wrapped
      }
    }
  }

  _shouldRetry(err: unknown, retryOn: string[]): boolean {
    // Check for specific HTTP status codes in retryOn (e.g. '429')
    if (err instanceof FlowExecutionError) {
      const cause = err.cause as { status?: number } | undefined
      if (cause?.status !== undefined && retryOn.includes(String(cause.status))) return true
    }
    // Check for network errors (TypeError with no cause — browser fetch failure)
    if (err instanceof TypeError && retryOn.includes('network')) return true
    return false
  }

  // ---------------------------------------------------------------------------
  // Parallel branch execution
  // ---------------------------------------------------------------------------

  /** Runs the fork's branches side by side; returns the join they converge at. */
  async _runBranches(walk: Walk, targets: string[], branches: Frame[]): Promise<string> {
    const { context } = walk
    // Create per-branch AbortControllers linked to the parent signal
    const branchControllers = branches.map(() => new AbortController())

    // Link parent abort signal to all branch controllers
    const abortAll = (): void => {
      for (const ctrl of branchControllers) ctrl.abort()
    }
    if (context.signal.aborted) abortAll()
    context.signal.addEventListener?.('abort', abortAll)

    // a branch that pauses leaves the others to go on to the join or to a pause of their own
    const paused: PausedBreakpoint[] = []
    try {
      await Promise.all(
        branches.map(async (branch, idx) => {
          // Each branch has its own snapshot of parent state and uses its own abort signal
          const branchContext: ExecutionContext = { ...context, signal: branchControllers[idx]!.signal }
          try {
            await this._walk({ ...walk, context: branchContext }, branch, true)
            if (branch.next === null || walk.graph.getNode(branch.next)?.type !== 'parallel_join') {
              // Branch terminated without reaching a parallel_join — structural error
              throw new FlowExecutionError({
                nodeId: targets[idx]!,
                message: `Branch starting at "${targets[idx]}" terminated without reaching a parallel_join node`,
              })
            }
          } catch (err) {
            if (err instanceof FlowPausedError) return void paused.push(...err.paused)
            // Abort all other branches when one fails
            for (let i = 0; i < branchControllers.length; i++) {
              if (i !== idx) branchControllers[i]!.abort()
            }
            throw err
          }
        }),
      )
    } finally {
      context.signal.removeEventListener?.('abort', abortAll)
    }

    if (paused.length) throw new FlowPausedError(paused)

    // All branches converge at the same join node
    return branches[0]!.next!
  }
}

/** What stays the same while one flow's graph is walked. */
interface Walk {
  spec: RuntimeFlowSpec
  graph: FlowGraph
  context: ExecutionContext
  prefix: string
  /** How often each node of this graph has run; branches count together. */
  runs: Record<string, number>
  /** The top-level run's record, when durable. */
  recorder?: Recorder
  /** Inside a subgraph: saving is the outer run's. */
  save?: () => Promise<void>
}

type AnyNode = { type: string; [key: string]: unknown }

/** The registered nodes a flow node runs, as [id, version]. */
function registeredRefs(node: AnyNode): [string, number][] {
  const steps = node.type === 'registered_node' ? [node] : node.type === 'map_nodes' ? ((node.steps as AnyNode[] | undefined) ?? []) : []
  return steps.map((step) => [step.node_id as string, step.node_version as number])
}

const nodesOf = (spec: unknown): { id: string; type: string; [key: string]: unknown }[] =>
  (spec as { nodes?: { id: string; type: string }[] } | undefined)?.nodes ?? []

function describeError(error: unknown): string {
  if (!(error instanceof Error)) return String(error)
  const cause = (error as { cause?: unknown }).cause
  return cause instanceof Error ? `${error.message}: ${cause.message}` : error.message
}

/** Which parts differ between what a run started on and what is there now. */
function changes(before: FlowFingerprint, now: FlowFingerprint): string[] {
  const out: string[] = before.flow === now.flow ? [] : ['the flow']
  for (const [what, a, b] of [['subflow', before.subflows, now.subflows], ['node', before.nodes, now.nodes]] as const) {
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) if (a[key] !== b[key]) out.push(`${what} "${key}"`)
  }
  return out
}

// Two overlapping runs of one stored run would both run the same nodes. This process is guarded here; others by the
// caller's `claim` port.
const active = new WeakMap<object, Set<string>>()
async function claim({ store, runId, claim: port }: FlowCheckpointing): Promise<() => Promise<void>> {
  const runs = active.get(store) ?? new Set<string>()
  active.set(store, runs)
  if (runs.has(runId)) throw new FlowResumeError(`Run "${runId}" is already being run here`)
  runs.add(runId)
  try {
    const release = port ? await port(runId) : undefined
    if (release === null) throw new FlowResumeError(`Run "${runId}" is being run elsewhere`)
    return async () => {
      try {
        await release?.()
      } finally {
        runs.delete(runId)
      }
    }
  } catch (error) {
    runs.delete(runId)
    throw error
  }
}
