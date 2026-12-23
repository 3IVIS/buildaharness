// What the runtime gives each flow node for the length of its run: its own budget meter under the run's, a model
// client that charges it, a signal that aborts when its time is up, and its trace. One scope covers all retries of
// the node.
import { BudgetMeter, meteredModel } from './budget'
import { FlowPausedError } from './checkpoint'
import type { ExecutionContext } from './context'
import { EventBus, type RuntimeEvent } from './events'
import type { FlowState } from './state'
import { beginNodeTrace, flowNodeInputs } from './trace'

type ScopedNode = { id: string; type: string; [key: string]: unknown }
type Outcome = { routeToNodeId?: string; retryCount?: number }

/** The run's event bus, also telling `seen` what passes through. */
class WatchedEventBus extends EventBus {
  constructor(
    private readonly inner: EventBus,
    private readonly seen: (event: RuntimeEvent) => void,
  ) {
    super()
  }

  override subscribe: EventBus['subscribe'] = (type, handler) => this.inner.subscribe(type, handler)

  override emit(event: RuntimeEvent): void {
    this.seen(event)
    this.inner.emit(event)
  }
}

export async function runNodeInScope<T extends Outcome>(
  node: ScopedNode,
  state: FlowState,
  context: ExecutionContext,
  work: (scoped: ExecutionContext) => Promise<T>,
): Promise<T> {
  const limits = context.nodeLimits?.[node.id]
  const sink = context.trace
  // nothing to count or record: the node sees the run's own context, as before
  if (!context.budget && !limits && !sink) return work(context)

  const trace = sink
    ? beginNodeTrace({
        nodeId: node.id,
        nodeType: node.type,
        ...(node.type === 'registered_node' ? { node: `${String(node.node_id)}@${String(node.node_version)}` } : {}),
        depth: context.subgraphDepth ?? 0,
        // read before the node runs, which is what it saw
        inputs: flowNodeInputs(node, state),
      })
    : undefined
  const meter = new BudgetMeter({ scope: `node "${node.id}"`, limits, parent: context.budget, onCall: trace?.onCall })
  const controller = new AbortController()
  const stop = () => controller.abort(context.signal.reason)
  context.signal.addEventListener?.('abort', stop, { once: true })
  if (context.signal.aborted) stop()
  const scoped: ExecutionContext = {
    ...context,
    llmClient: meteredModel(context.llmClient, meter, { signal: controller.signal }),
    budget: meter,
    signal: controller.signal,
    // a registered node says through its events that it fell back
    ...(trace && node.type === 'registered_node'
      ? { eventBus: new WatchedEventBus(context.eventBus, (e) => e.type === 'node:event' && trace.event(e.event)) }
      : {}),
  }

  // a breakpoint is a wait for a person, which is not time spent by the run
  const waiting = node.type === 'hitl_breakpoint'
  let unwatch: (() => void) | undefined
  const limited = async (): Promise<T> => {
    meter.start()
    if (waiting) {
      meter.pause()
      return work(scoped)
    }
    // calls and tokens are checked at each call; time also has to be checked before a node that makes none
    if (meter.timeLeft() <= 0) meter.assertWithin()
    return new Promise<T>((resolve, reject) => {
      let over = false
      unwatch = meter.watchTime((error) => {
        over = true
        controller.abort(error)
        context.eventBus.emit({ type: 'node:error', nodeId: node.id, error })
        reject(error)
      })
      // the work left behind sees the abort; what it does after that is ignored
      if (!over) work(scoped).then(resolve, reject)
    })
  }

  try {
    const result = await limited()
    trace?.finish(sink!, { route: result.routeToNodeId, attempts: (result.retryCount ?? 0) + 1 })
    return result
  } catch (error) {
    // a pause is no outcome: the run that carries the node on records it
    if (!(error instanceof FlowPausedError)) trace?.finish(sink!, { error, aborted: context.signal.aborted })
    throw error
  } finally {
    if (waiting) meter.resume()
    unwatch?.()
    context.signal.removeEventListener?.('abort', stop)
  }
}
