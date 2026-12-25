// Messages sent while a task runs: held, handed out one at a time, and never dropped. Browser-safe, and unaware of what the
// messages mean: the caller decides what each one is for.

export interface InboxMessage {
  message: string
  enqueuedAt: number
}

export class MessageInbox {
  private queue: InboxMessage[] = []

  enqueue(message: string): void {
    this.queue.push({ message, enqueuedAt: Date.now() })
  }

  /** Drains everything queued since the last poll, oldest first; nothing is delivered twice. */
  poll(): InboxMessage[] {
    const drained = this.queue
    this.queue = []
    return drained
  }

  /** Takes back the latest waiting message with this text. False when it has already been polled. */
  remove(message: string): boolean {
    const at = this.queue.map((m) => m.message).lastIndexOf(message)
    if (at < 0) return false
    this.queue.splice(at, 1)
    return true
  }

  get pendingCount(): number {
    return this.queue.length
  }
}

/**
 * Where a message goes. `note`: the running task reads it before its next step (takeNotes). `later`: it runs on its own once the
 * task has ended (drainUnconsumed). `update` is handed to the poller as well, e.g. to cancel what is running.
 */
export interface Delivery<U = never> {
  to: 'note' | 'later'
  update?: U
}

export interface InboxReconciler<U> {
  /**
   * Call at a step boundary. Takes at most one waiting message and decides what it is for; returns that decision's update, else
   * null. If `decide` throws, the message is kept for later and the error passed on.
   */
  poll(): Promise<U | null>
  /** Messages to apply to the running task, each returned once and counted as applied: call it only when about to use them. */
  takeNotes(): string[]
  /**
   * Everything still to be run after the task: messages for later, notes never taken and messages never decided, oldest first.
   * The caller must run them or put them back on its inbox. Messages sent after the last poll are still in the inbox itself.
   */
  drainUnconsumed(): InboxMessage[]
}

export function createInboxReconciler<U = never>(params: {
  inbox: MessageInbox
  decide: (message: InboxMessage) => Promise<Delivery<U>>
}): InboxReconciler<U> {
  const { inbox, decide } = params
  let buffer: InboxMessage[] = []
  let notes: InboxMessage[] = []
  let later: InboxMessage[] = []

  // The order messages came off the inbox. Not their timestamps: several can share a millisecond (pasted or piped lines).
  const arrival = new WeakMap<InboxMessage, number>()
  let arrived = 0

  return {
    poll: async () => {
      for (const message of inbox.poll()) {
        arrival.set(message, arrived++)
        buffer.push(message)
      }
      const next = buffer.shift()
      if (!next) return null
      let delivery: Delivery<U>
      try {
        delivery = await decide(next)
      } catch (error) {
        // The caller may carry on past a failed poll, so a message already taken off the queue must not vanish with it.
        later.push(next)
        throw error
      }
      if (delivery.to === 'note') notes.push(next)
      else later.push(next)
      return delivery.update ?? null
    },
    takeNotes: () => {
      const taken = notes
      notes = []
      return taken.map((m) => m.message)
    },
    drainUnconsumed: () => {
      const remaining = [...notes, ...later, ...buffer].sort((a, b) => arrival.get(a)! - arrival.get(b)!)
      notes = []
      later = []
      buffer = []
      return remaining
    },
  }
}
