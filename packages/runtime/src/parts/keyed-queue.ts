/**
 * Runs operations one after another per key, and together across keys. A step that reads a record, waits for a model and saves it
 * would, run twice at once on the same record, let the later save erase the earlier; queueing by the record's key prevents that.
 * Reads can be left out so they never wait behind a long step. Browser-safe, no storage: the queue lives as long as the object.
 */

export interface KeyedQueue {
  /** Runs `task` after every earlier task of the same key has settled (whether it succeeded or failed). The result is the task's own. */
  run<T>(key: string, task: () => T | Promise<T>): Promise<T>
  /** How many tasks of the key (or of all keys) have been queued and not yet settled, the running one included. */
  pending(key?: string): number
  /** Resolves when everything queued so far for the key (or for all keys) has settled. */
  idle(key?: string): Promise<void>
}

export function createKeyedQueue(): KeyedQueue {
  const tails = new Map<string, Promise<unknown>>()
  const counts = new Map<string, number>()
  return {
    run<T>(key: string, task: () => T | Promise<T>): Promise<T> {
      const result = (tails.get(key) ?? Promise.resolve()).then(task, task)
      counts.set(key, (counts.get(key) ?? 0) + 1)
      const tail: Promise<unknown> = result.then(
        () => undefined,
        () => undefined,
      )
      tails.set(key, tail)
      void tail.then(() => {
        const left = (counts.get(key) ?? 1) - 1
        if (left <= 0) {
          counts.delete(key)
          // Nothing newer was queued: the finished chain need not be kept.
          if (tails.get(key) === tail) tails.delete(key)
        } else counts.set(key, left)
      })
      return result as Promise<T>
    },
    pending(key) {
      if (key !== undefined) return counts.get(key) ?? 0
      let n = 0
      for (const c of counts.values()) n += c
      return n
    },
    async idle(key) {
      for (;;) {
        const live = (key !== undefined ? [tails.get(key)] : [...tails.values()]).filter((t): t is Promise<unknown> => t !== undefined)
        if (live.length === 0) return
        // A task queued while waiting extends the chain, so look again.
        await Promise.all(live)
        await Promise.resolve()
      }
    },
  }
}

export interface SerializeOptions {
  /**
   * The key of a call, or undefined / empty when the call is not queued (it runs at once). Default: the first argument when it is a string.
   */
  keyOf?: (method: string, args: readonly unknown[]) => string | undefined
  /** Methods that only read: never queued. Pass them in; there is no built-in list. */
  readOnly?: ReadonlySet<string> | readonly string[] | ((method: string) => boolean)
  /** Share a queue (to ask `pending`) instead of making one. */
  queue?: KeyedQueue
}

/**
 * The object with every method call queued by key. A method returns a promise either way. The calls the object makes on itself are not queued
 * again (the methods run on the object, not on the wrapper), so a step that calls another cannot wait on itself.
 */
export function serializeByKey<T extends object>(service: T, options: SerializeOptions = {}): T {
  const queue = options.queue ?? createKeyedQueue()
  const keyOf = options.keyOf ?? ((_m: string, args: readonly unknown[]) => (typeof args[0] === 'string' ? args[0] : undefined))
  const ro = options.readOnly
  const isReadOnly = (m: string): boolean => (ro === undefined ? false : typeof ro === 'function' ? ro(m) : Array.isArray(ro) ? ro.includes(m) : (ro as ReadonlySet<string>).has(m))
  return new Proxy(service, {
    get(target, prop) {
      const member = Reflect.get(target, prop, target) as unknown
      if (typeof member !== 'function' || typeof prop !== 'string' || isReadOnly(prop)) return member
      return (...args: unknown[]): Promise<unknown> => {
        const key = keyOf(prop, args)
        const run = (): unknown => (member as (...a: unknown[]) => unknown).apply(target, args)
        if (!key) return Promise.resolve(run())
        return queue.run(key, run) as Promise<unknown>
      }
    },
  })
}
