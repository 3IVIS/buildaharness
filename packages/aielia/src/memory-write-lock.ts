// One writer at a time for memory (the shared lock in `@buildaharness/runtime`, fact-memory-store): every MemoryService in this
// JavaScript context shares this one lock, and so do browser tabs of one origin where the Web Locks API exists.
// Not covered: two processes sharing one directory of files (two CLI sessions), which needs a lock the storage layer provides.
import { createWriteLock } from '@buildaharness/runtime'

/** Runs `task` after every earlier memory write has finished. Not reentrant: a task must never call this again. */
export const withMemoryWriteLock: <T>(task: () => Promise<T>) => Promise<T> = createWriteLock('aielia-memory-write')
