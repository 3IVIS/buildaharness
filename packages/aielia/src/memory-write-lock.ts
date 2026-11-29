// One writer at a time for memory. Every memory change is a read-modify-write of one or more whole lists, so two
// that overlap would each start from the same snapshot and the later one would silently drop the earlier one.
//
// What this covers: every MemoryService in this JavaScript context (also two instances over one store, e.g. after a
// config change rebuilds the assistant) and, where the Web Locks API exists (browser tabs and webview windows of one
// origin, in a secure context), other contexts sharing the same IndexedDB. What it does not cover: two processes
// sharing one directory of files (two CLI sessions), which would need a lock the storage layer provides.

/** The part of the Web Locks API used here; typed structurally so this module needs no DOM types. */
interface LockManagerLike {
  request<T>(name: string, callback: () => Promise<T>): Promise<T>
}

const LOCK_NAME = 'aielia-memory-write'

let tail: Promise<unknown> = Promise.resolve()

/** Runs `task` after every earlier memory write has finished. Not reentrant: a task must never call this again. */
export function withMemoryWriteLock<T>(task: () => Promise<T>): Promise<T> {
  const locked = (): Promise<T> => {
    const locks = (globalThis as { navigator?: { locks?: LockManagerLike } }).navigator?.locks
    return locks ? locks.request(LOCK_NAME, task) : task()
  }
  const run = tail.then(locked, locked)
  tail = run.catch(() => undefined)
  return run
}
