// One execution per staged action, across tabs and processes that share a store. A lock the holder's death releases says whether an
// answer is being carried out right now; a state kept in the shared store says what became of it. Both are read and written only
// while the lock is held. Every doubt ends in "not run". No Node import. Shared part (parts.approval_resolution).

/** A lock shared by everyone who shares the store. `createFileLock` fits for processes that share a folder. */
export interface ClaimLock {
  /** Null when another holds it; the returned function releases it. Rejects where no lock can be had at all. */
  claim(name: string): Promise<(() => Promise<void>) | null>
}

interface LockManagerLike {
  request(name: string, options: { ifAvailable: boolean }, callback: (lock: unknown) => unknown): Promise<unknown>
}

const webLockClaims = new WeakMap<object, ClaimLock>()
const noWebLocks: ClaimLock = { claim: async () => { throw new Error('This browser has no Web Locks') } }

/** The Web Locks of the page's origin (shared between tabs, released when a tab closes). Without them every claim is refused. */
export function webLocksClaim(locks: LockManagerLike | undefined = (globalThis as { navigator?: { locks?: LockManagerLike } }).navigator?.locks): ClaimLock {
  if (!locks) return noWebLocks
  let made = webLockClaims.get(locks)
  if (!made) {
    made = {
      claim: (name) =>
        new Promise((resolve, reject) => {
          let release = (): void => {}
          const holding = new Promise<void>((done) => (release = done))
          const request: Promise<unknown> = locks.request(name, { ifAvailable: true }, (lock) => {
            if (!lock) return resolve(null)
            resolve(async () => {
              release()
              await request
            })
            return holding
          })
          request.catch(reject)
        }),
    }
    webLockClaims.set(locks, made)
  }
  return made
}

const processLocks = new WeakMap<object, ClaimLock>()

/** A lock within this process only, one per `scope` (the shared store): for a store no other process can reach. */
export function processClaim(scope: object): ClaimLock {
  let made = processLocks.get(scope)
  if (!made) {
    const held = new Set<string>()
    made = {
      async claim(name) {
        if (held.has(name)) return null
        held.add(name)
        return async () => void held.delete(name)
      },
    }
    processLocks.set(scope, made)
  }
  return made
}

export interface ClaimState {
  /** `claimed`: being carried out, or (when the lock is free) left unfinished. `failed`: the try ended in an error and the action is still staged. */
  status: 'claimed' | 'done' | 'failed' | 'dropped'
  approved: boolean
  /** Who has been told of a failed try, so may approve again. */
  seenBy?: string[]
}

export type ClaimRefusal = 'in_progress' | 'approved' | 'declined' | 'interrupted' | 'dropped' | 'gone' | 'failed_elsewhere' | 'no_lock'

export interface ActionClaimsOptions {
  lock: ClaimLock
  store: { get(key: string): Promise<unknown>; set(key: string, value: unknown): Promise<unknown>; delete(key: string): Promise<unknown> }
  /** How often a held lock is tried again before the answer is refused (a lock held for a moment by someone only looking). Default 5. */
  attempts?: number
  waitMs?: number
}

export interface ActionClaims {
  /**
   * Carries out one answer to one staged action, or says why not. `isStaged` says whether the action is still there, not carried out.
   * Declining needs no lock where none can be had: it only removes.
   */
  run<T>(id: string, approved: boolean, isStaged: () => Promise<boolean>, work: () => Promise<T>): Promise<{ refused: ClaimRefusal } | { value: T }>
  /** Looks at an action while nobody can answer it; `busy` when somebody is answering it. */
  inspect<T>(id: string, look: (state: ClaimState | undefined) => Promise<T>): Promise<T | 'busy'>
  /** To be called inside `inspect`: the action will never be offered or run again. */
  drop(id: string): Promise<void>
  /**
   * Ends requests that are no longer wanted (their conversation was deleted or taken back): under all their locks at once, each one
   * not yet carried out is written as dropped, then `discard` removes it. `busy`, and nothing changed, when any is being answered.
   * `change` runs while the locks are held, so nothing can be approved between it and the drop.
   */
  revoke<T>(ids: readonly string[], discard: (id: string) => Promise<void>, change: () => Promise<T>): Promise<{ busy: true } | { busy: false; value: T }>
  /** To be called inside `inspect`: the person was shown that the last try failed. */
  seen(id: string): Promise<void>
}

export function createActionClaims(options: ActionClaimsOptions): ActionClaims {
  const { lock, store, attempts = 5, waitMs = 100 } = options
  const me = Math.random().toString(36).slice(2) // only tells holders apart; not a secret
  const keyOf = (id: string): string => `action-claim:${id}`
  const read = async (id: string): Promise<ClaimState | undefined> => ((await store.get(keyOf(id))) as ClaimState | null | undefined) ?? undefined
  const write = (id: string, state: ClaimState): Promise<unknown> => store.set(keyOf(id), state)
  /** Null when another still holds it after the tries; rejects where no lock can be had. */
  const acquire = async (id: string): Promise<(() => Promise<void>) | null> => {
    let release: (() => Promise<void>) | null = null
    for (let tried = 1; !(release = await lock.claim(keyOf(id))) && tried < attempts; tried++) await new Promise((resolve) => setTimeout(resolve, waitMs))
    return release
  }

  return {
    async run(id, approved, isStaged, work) {
      let release: (() => Promise<void>) | null = null
      try {
        release = await acquire(id)
        if (!release) return { refused: 'in_progress' }
      } catch {
        if (approved) return { refused: 'no_lock' }
      }
      try {
        const before = await read(id)
        if (before?.status === 'claimed') return { refused: 'interrupted' }
        if (before?.status === 'done') return { refused: before.approved ? 'approved' : 'declined' }
        if (before?.status === 'dropped') return { refused: 'dropped' }
        if (approved && before?.status === 'failed' && !before.seenBy?.includes(me)) return { refused: 'failed_elsewhere' }
        if (!(await isStaged())) return { refused: 'gone' }
        // Written before anything is done: if this process dies from here on, the action is never run again.
        await write(id, { status: 'claimed', approved })
        let threw = true
        try {
          const value = await work()
          threw = false
          return { value }
        } finally {
          // A store that cannot be written now leaves the claim standing, which can never run the action again.
          const left = await isStaged().catch(() => false)
          const settled = !left ? write(id, { status: 'done', approved }) : threw ? write(id, { status: 'failed', approved, seenBy: [me] }) : store.delete(keyOf(id))
          await settled.catch(() => undefined)
        }
      } finally {
        await release?.()
      }
    },
    async inspect(id, look) {
      let release: (() => Promise<void>) | null | undefined
      try {
        release = await lock.claim(keyOf(id))
      } catch {
        release = undefined // no locks here: nothing can be approved either
      }
      if (release === null) return 'busy'
      try {
        return await look(await read(id))
      } finally {
        await release?.()
      }
    },
    async revoke(ids, discard, change) {
      const unique = [...new Set(ids)]
      const releases: (() => Promise<void>)[] = []
      try {
        for (const id of unique) {
          try {
            const release = await acquire(id)
            if (!release) return { busy: true }
            releases.push(release)
          } catch {
            break // no locks here: nothing can be approved either
          }
        }
        for (const id of unique) {
          if ((await read(id))?.status === 'done') continue
          await write(id, { status: 'dropped', approved: false })
          await discard(id)
        }
        return { busy: false, value: await change() }
      } finally {
        for (const release of releases) await release()
      }
    },
    async drop(id) {
      await write(id, { status: 'dropped', approved: false })
    },
    async seen(id) {
      const state = await read(id)
      if (state?.status === 'failed' && !state.seenBy?.includes(me)) await write(id, { ...state, seenBy: [...(state.seenBy ?? []), me] })
    },
  }
}
