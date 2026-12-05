// Map over a list with bounded concurrency, per-item failure and partial results. Browser-safe: no node:* imports.
import type { Budget, BudgetConsumption } from '@buildaharness/harness'
import type { ProgressListener } from './progress'

/** done/failed: the item's function returned/threw. abandoned: still running when the signal aborted. not_started: never called. */
export type ItemOutcome<R> =
  | { status: 'done'; value: R }
  | { status: 'failed'; error: unknown }
  | { status: 'abandoned' }
  | { status: 'not_started' }

/** Why the run ended. Anything but `complete` means at least one item was abandoned or never started. */
export type MapListStatus = 'complete' | 'aborted' | 'stopped' | 'budget_exhausted'

export interface MapItemContext {
  signal?: AbortSignal
  /** What the budget has left for this item to size itself by: everything spent and reserved before it. */
  budget?: Budget
}

export interface MapBudget<T, R> {
  budget: Budget
  /** Held while an item runs, so items running side by side cannot all start on the same remainder. Default one call. */
  reserve?: (item: T, index: number) => BudgetConsumption
  /** What a finished item really cost, replacing its reservation. Default, and always for an abandoned item: the reservation. */
  charge?: (outcome: { status: 'done'; value: R } | { status: 'failed'; error: unknown }, item: T, index: number) => BudgetConsumption
}

export interface MapListOptions<T, R> {
  /** Most items in flight at once (at least 1, the default: a plain sequential loop). */
  concurrency?: number
  /**
   * continue (default): a throwing item is recorded as `failed` and the rest run.
   * throw: the call rejects with that error at once and no further item starts. Items already running are not awaited.
   */
  onItemError?: 'continue' | 'throw'
  /**
   * Hard stop: no further item starts and the call returns without waiting for the ones running (they come back `abandoned` and
   * their late results are dropped). Each item gets the signal; cancelling its own work, and any writes it makes, is up to it.
   */
  signal?: AbortSignal
  /** Soft stop, asked before each item starts: true starts no further item; the ones running finish and keep their results. */
  shouldStop?: () => boolean
  /** Asked before each item starts: once exhausted, no further item starts. It does not cut short an item that is running. */
  budget?: MapBudget<T, R>
  /** After each item that finished (not for abandoned or never-started ones). */
  onSettled?: (progress: { done: number; failed: number; total: number; index: number; outcome: ItemOutcome<R> }) => void
  /** Count events for a surface to render inline: 0 of n before the first item, then one per item that finished. */
  progress?: { label: string; emit: ProgressListener }
}

export interface MapListResult<R> {
  /** One per item, in the order of the items. */
  outcomes: ItemOutcome<R>[]
  status: MapListStatus
  /** The budget with everything this run spent, when one was given. */
  budget?: Budget
}

export async function mapList<T, R>(
  items: readonly T[],
  options: MapListOptions<T, R>,
  fn: (item: T, index: number, context: MapItemContext) => Promise<R>,
): Promise<MapListResult<R>> {
  const { signal, shouldStop, budget: limits, onSettled, onItemError = 'continue' } = options
  const limit = Math.max(1, Math.floor(options.concurrency ?? 1) || 1)
  const outcomes: ItemOutcome<R>[] = items.map(() => ({ status: 'not_started' }))
  const running = new Map<number, { work: Promise<void>; reserved: BudgetConsumption }>()
  let spent = limits?.budget
  let next = 0, done = 0, failed = 0
  let halted: Exclude<MapListStatus, 'complete'> | undefined
  let closed = false
  // The error that ends the run. Kept aside, not left to the race below: the item may leave `running` before it is raced again.
  const ended: { fatal?: { error: unknown } } = {}
  const fail = (error: unknown): void => {
    ended.fatal ??= { error }
    closed = true
  }

  const throwIfFatal = (): void => {
    if (ended.fatal) throw ended.fatal.error
  }

  const committed = (): Budget | undefined => {
    let b = spent
    for (const { reserved } of running.values()) b = b?.consume(reserved)
    return b
  }

  let onAbort: (() => void) | undefined
  const aborted = signal
    ? new Promise<void>((resolve) => {
        onAbort = () => resolve()
        signal.addEventListener('abort', onAbort, { once: true })
      })
    : undefined

  const report = (): void => {
    options.progress?.emit({ kind: 'count', label: options.progress.label, done: done + failed, total: items.length, ...(failed ? { failed } : {}) })
  }

  const run = async (index: number, context: MapItemContext): Promise<void> => {
    const item = items[index] as T
    let outcome: { status: 'done'; value: R } | { status: 'failed'; error: unknown }
    try {
      outcome = { status: 'done', value: await fn(item, index, context) }
    } catch (error) {
      outcome = { status: 'failed', error }
    }
    if (closed) return
    const reserved = running.get(index)!.reserved
    running.delete(index)
    if (limits) spent = spent!.consume(limits.charge ? limits.charge(outcome, item, index) : reserved)
    outcomes[index] = outcome
    if (outcome.status === 'failed') {
      failed++
      if (onItemError === 'throw') return fail(outcome.error)
    } else done++
    onSettled?.({ done, failed, total: items.length, index, outcome })
    report()
  }

  try {
    if (items.length > 0) report()
    for (;;) {
      while (!ended.fatal && !halted && next < items.length && running.size < limit) {
        if (signal?.aborted) halted = 'aborted'
        else if (shouldStop?.()) halted = 'stopped'
        else {
          const available = committed()
          if (available?.isExhausted()) {
            // A running item may charge less than it reserved, so only give up once nothing is left to settle.
            if (running.size === 0) halted = 'budget_exhausted'
            break
          }
          const index = next++
          const reserved = limits ? (limits.reserve?.(items[index] as T, index) ?? { calls: 1 }) : {}
          const entry = { work: Promise.resolve(), reserved }
          running.set(index, entry)
          // Never rejects: a failing callback (charge, onSettled) ends the run like a throwing item.
          entry.work = run(index, { signal, budget: available }).catch(fail)
        }
      }
      throwIfFatal()
      if (running.size === 0) break
      const settled = Promise.race([...running.values()].map((r) => r.work))
      await (aborted ? Promise.race([settled, aborted]) : settled)
      throwIfFatal()
      if (signal?.aborted && running.size > 0) {
        for (const [index, { reserved }] of running) {
          outcomes[index] = { status: 'abandoned' }
          spent = spent?.consume(reserved)
        }
        running.clear()
        halted = 'aborted'
        break
      }
    }
  } finally {
    closed = true
    if (onAbort) signal!.removeEventListener('abort', onAbort)
  }

  const cutShort = outcomes.some((o) => o.status === 'abandoned' || o.status === 'not_started')
  return { outcomes, status: cutShort ? (halted ?? 'complete') : 'complete', ...(spent ? { budget: spent } : {}) }
}

/**
 * Run `fn` over `items` with at most `limit` in flight, for callers that write into their own structures and handle their own
 * failures: the first one that escapes `fn` rejects the call and no further item starts.
 */
export async function mapLimit<T>(items: readonly T[], limit: number, fn: (item: T, index: number) => Promise<void>): Promise<void> {
  await mapList<T, void>(items, { concurrency: limit, onItemError: 'throw' }, fn)
}
