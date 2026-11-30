// What the runtime gives each flow node for the length of its run: its own budget meter under the run's, a model
// client that charges it, and a signal that aborts when its time is up. One scope covers all retries of the node.
import { BudgetMeter, meteredModel } from './budget'
import type { ExecutionContext } from './context'

type ScopedNode = { id: string; type: string }

export async function runNodeInScope<T>(node: ScopedNode, context: ExecutionContext, work: (scoped: ExecutionContext) => Promise<T>): Promise<T> {
  const limits = context.nodeLimits?.[node.id]
  // nothing to count: the node sees the run's own context, as before
  if (!context.budget && !limits) return work(context)

  const meter = new BudgetMeter({ scope: `node "${node.id}"`, limits, parent: context.budget })
  const controller = new AbortController()
  const stop = () => controller.abort(context.signal.reason)
  context.signal.addEventListener?.('abort', stop, { once: true })
  if (context.signal.aborted) stop()
  const scoped: ExecutionContext = {
    ...context,
    llmClient: meteredModel(context.llmClient, meter, { signal: controller.signal }),
    budget: meter,
    signal: controller.signal,
  }

  // a breakpoint is a wait for a person, which is not time spent by the run
  const waiting = node.type === 'hitl_breakpoint'
  let unwatch: (() => void) | undefined
  try {
    meter.start()
    if (waiting) {
      meter.pause()
      return await work(scoped)
    }
    // calls and tokens are checked at each call; time also has to be checked before a node that makes none
    if (meter.timeLeft() <= 0) meter.assertWithin()
    return await new Promise<T>((resolve, reject) => {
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
  } finally {
    if (waiting) meter.resume()
    unwatch?.()
    context.signal.removeEventListener?.('abort', stop)
  }
}
