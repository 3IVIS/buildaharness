import { AbortedError } from './errors'

/** A wait for a person ends when the run is stopped; what they answer afterwards is ignored. */
export function untilStopped<T>(wait: Promise<T>, signal: AbortSignal, nodeId: string): Promise<T> {
  wait.catch(() => undefined)
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(new AbortedError({ nodeId }))
    if (signal.aborted) return stop()
    signal.addEventListener?.('abort', stop, { once: true })
    wait.then(resolve, reject).finally(() => signal.removeEventListener?.('abort', stop))
  })
}
