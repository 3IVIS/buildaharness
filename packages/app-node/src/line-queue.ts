/**
 * Handles lines one at a time, in arrival order. A 'line' event does not wait for the previous line's async handler,
 * so piped or pasted input would otherwise run several commands at once.
 */
export function createLineQueue(
  handle: (line: string) => Promise<void>,
  onError: (error: unknown) => void,
): { enqueue(line: string): Promise<void>; idle(): Promise<void> } {
  let tail: Promise<void> = Promise.resolve()
  return {
    /** Resolves when this line has been handled. Never rejects: a throw goes to `onError` and later lines still run. */
    enqueue(line) {
      tail = tail.then(() => handle(line)).catch(onError)
      return tail
    },
    /** Resolves when nothing is queued, including lines queued while waiting. */
    async idle() {
      let seen: Promise<void> | undefined
      while (seen !== tail) {
        seen = tail
        await seen
      }
    },
  }
}
