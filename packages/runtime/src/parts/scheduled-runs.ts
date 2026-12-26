// The runner of a run store: what is due is run once, however long nobody looked; one run per item; a daily cost cap;
// an item that keeps failing is switched off; everything can be paused. The host calls `tick` as often as it likes.
// Pure: storage, lock, clock and the running itself come from the host. It never repeats a time it has dealt with:
// the time is written down before the run starts.
import { canonicalJson } from './canonical'
import { dueRun, nextOccurrence, type MissedPolicy, type RecurrenceRule } from './recurrence'
import type { FileLock, HeldLock } from './file-lock'
import type { RunStore } from './run-store'
import type { MemoryAdapter } from '../memory/adapter'

export type ScheduledTrigger = 'schedule' | 'catch_up' | 'person' | 'test'

export interface ScheduledItem {
  id: string
  on: boolean
  rule: RecurrenceRule
  missed: MissedPolicy
  /** Cost allowed for one run, and for the runs started in any 24 hours. */
  perRunUsd?: number
  perDayUsd?: number
  maxRunMs?: number
}

export interface ScheduledRun {
  id: string
  itemId: string
  startedAt: number
  /** Over for good. A run that is not is carried on by the next tick. */
  ended: boolean
  /** How an ended run went, for switching off what keeps failing. Undefined: neither (stopped, skipped, a trial). */
  outcome?: 'done' | 'failed'
  /** It waits for a person, so nothing working on it is as it should be. */
  waiting?: boolean
  costUsd: number
}

export interface AdvanceContext {
  /** False once another process may have taken over: ask before an act that must not happen twice. */
  held(): Promise<boolean>
  /** Aborted when the item's run time is used up. */
  signal: AbortSignal
  /** What this run may still cost, what it has cost so far included. Undefined: no cap. */
  capUsd?: number
}

export interface ScheduledRunsPorts<T, R, A> {
  store: RunStore<T, R>
  /** The runner's own memory (when each item was last dealt with); it must survive a restart. */
  state: Pick<MemoryAdapter, 'get' | 'set' | 'delete'>
  /** Without it only this process is guarded. */
  lock?: Pick<FileLock, 'tryLock'>
  now?: () => number
  newId?: () => string
  item: (item: T) => ScheduledItem
  run: (run: R) => ScheduledRun
  /** The item switched on or off. The store may refuse to keep it on. */
  switched: (item: T, on: boolean) => T
  create: (item: T, run: { id: string; trigger: ScheduledTrigger; now: number }) => R
  /** A run given up without (further) running: skipped or missed times, a discarded or broken run. */
  end: (run: R, how: { state: 'skipped' | 'missed' | 'stopped' | 'failed'; reason: string; now: number }) => R
  /** Starts or carries on a run. `approval` is the person's yes, passed through untouched. */
  advance: (item: T, run: R, context: AdvanceContext, approval?: A) => Promise<R>
  /** Called once when a run is over. `discarded` is a person's no. */
  ended?: (item: T, run: R, how: { discarded: boolean }) => void | Promise<void>
  switchedOff?: (item: T, reason: string) => void | Promise<void>
  /** Failures in a row after which an item is switched off. Default 3. */
  maxFailures?: number
}

export interface TickResult<R> {
  /** False when another runner is at work, or everything is paused: nothing was looked at. */
  active: boolean
  paused?: boolean
  /** The runs started, carried to their end or recorded as not run. */
  runs: R[]
  errors: { itemId: string; reason: string }[]
}

export type RunAnswer<R> = { ok: true; run: R } | { ok: false; reason: string }

export interface ScheduledRuns<T, R, A> {
  tick(): Promise<TickResult<R>>
  /**
   * Ends the runs of an item that nothing is working on any more (the app or tab was closed while they ran), as stopped, so that
   * they do not stay "running" and block the next one. Nothing is done again or sent. A run that waits for a yes is left. Nothing
   * happens while a runner advances the item. Returns the runs ended. `runNow` does this itself.
   */
  recover(itemId: string): Promise<R[]>
  /** A person's own "run now" or test. */
  runNow(itemId: string, trigger?: 'person' | 'test'): Promise<RunAnswer<R>>
  approve(runId: string, approval: A): Promise<RunAnswer<R>>
  discard(runId: string): Promise<RunAnswer<R>>
  /** Why the runner switched the item off by itself. Gone once a person switches it on or off. */
  switchedOffReason(itemId: string): Promise<string | undefined>
  /** When an item that is on comes due next, counted as the runner counts it. Undefined when it is off, by hand or over. */
  nextAt(itemId: string): Promise<number | undefined>
  /** Switching on counts from now: an earlier time is not a missed one. Returns the item as stored. */
  setOn(itemId: string, on: boolean): Promise<T | undefined>
  pauseAll(paused: boolean): Promise<void>
  paused(): Promise<boolean>
  /** Runs `task` while no runner advances this item. Undefined when one is at it. */
  whileHeld<V>(itemId: string, task: () => Promise<V>): Promise<{ value: V } | undefined>
}

interface ItemState {
  rule: string
  since: number
  failures: number
}

const DAY = 24 * 3_600_000
const INTERRUPTED = 'it was interrupted before it finished'
const PAUSED = 'runner:paused'
const stateKey = (itemId: string) => `runner:item:${itemId}`
const offKey = (itemId: string) => `runner:off:${itemId}`

export function createScheduledRuns<T, R, A = unknown>(ports: ScheduledRunsPorts<T, R, A>): ScheduledRuns<T, R, A> {
  const { store, state, lock, now = Date.now, newId = () => crypto.randomUUID(), maxFailures = 3 } = ports
  const busy = new Set<string>()

  /** Null when this or another process already holds the name. */
  const acquire = async (name: string): Promise<HeldLock | null> => {
    if (busy.has(name)) return null
    busy.add(name)
    const outer = lock ? await lock.tryLock(name).catch((error) => { busy.delete(name); throw error }) : undefined
    if (outer === null) {
      busy.delete(name)
      return null
    }
    return {
      held: async () => (outer ? outer.held() : true),
      release: async () => {
        busy.delete(name)
        await outer?.release()
      },
    }
  }

  const paused = async () => (await state.get(PAUSED)) === true
  const readState = async (id: string) => (await state.get(stateKey(id))) as ItemState | undefined
  const freshState = (item: ScheduledItem): ItemState => ({ rule: canonicalJson(item.rule), since: now(), failures: 0 })

  const load = async (id: string): Promise<T | undefined> => {
    const found = await store.get(id)
    return found.status === 'ok' ? found.value : undefined
  }
  const openRuns = async (id: string) => (await store.runsOf(id)).filter((r) => !ports.run(r).ended)
  const spentToday = async (id: string, except?: string) =>
    (await store.runsOf(id))
      .map(ports.run)
      .filter((r) => r.id !== except && now() - r.startedAt < DAY)
      .reduce((sum, r) => sum + r.costUsd, 0)

  const setOn: ScheduledRuns<T, R, A>['setOn'] = async (id, on) => {
    const stored = await store.update(id, (current) => current && ports.switched(current, on))
    if (stored && ports.item(stored).on) await state.set(stateKey(id), freshState(ports.item(stored)))
    else await state.delete(stateKey(id))
    await state.delete(offKey(id))
    return stored
  }

  /** Saves a run and, when it is over, counts it and tells the host. */
  const settle = async (item: T, run: R, discarded = false): Promise<R> => {
    await store.saveRun(run)
    const info = ports.run(run)
    if (!info.ended) return run
    await ports.ended?.(item, run, { discarded })
    const kept = await readState(info.itemId)
    if (!kept || discarded || !info.outcome) return run
    const failures = info.outcome === 'failed' ? kept.failures + 1 : 0
    await state.set(stateKey(info.itemId), { ...kept, failures })
    if (failures >= maxFailures) {
      const off = await setOn(info.itemId, false)
      const reason = `switched off after ${failures} failed runs in a row`
      if (off) {
        await state.set(offKey(info.itemId), reason)
        await ports.switchedOff?.(off, reason)
      }
    }
    return run
  }

  const advance = async (item: T, run: R, held: HeldLock, approval?: A): Promise<R> => {
    const { perRunUsd, perDayUsd, maxRunMs } = ports.item(item)
    const info = ports.run(run)
    const left = perDayUsd === undefined ? undefined : Math.max(0, perDayUsd - (await spentToday(info.itemId, info.id)))
    const capUsd = left === undefined ? perRunUsd : perRunUsd === undefined ? left : Math.min(perRunUsd, left)
    const abort = new AbortController()
    const timer = maxRunMs === undefined ? undefined : setTimeout(() => abort.abort(), maxRunMs)
    let next: R
    try {
      next = await ports.advance(item, run, { held: held.held, signal: abort.signal, ...(capUsd !== undefined && { capUsd }) }, approval)
    } catch (error) {
      next = ports.end(run, { state: 'failed', reason: error instanceof Error ? error.message : String(error), now: now() })
    } finally {
      clearTimeout(timer)
    }
    // whoever took over owns the record now
    if (!(await held.held())) return next
    return settle(item, next)
  }

  /** Only under the item's lock: then an unfinished run that does not wait for a person was cut off. */
  const endInterrupted = async (item: T, held: HeldLock): Promise<R[]> => {
    const ended: R[] = []
    for (const open of await openRuns(ports.item(item).id)) {
      if (ports.run(open).waiting) continue
      // carried on with an aborted signal: nothing runs, and what was under way (a send, maybe) is still reported
      const abort = new AbortController()
      abort.abort()
      let next: R
      try {
        next = await ports.advance(item, open, { held: held.held, signal: abort.signal })
      } catch (error) {
        next = ports.end(open, { state: 'failed', reason: error instanceof Error ? error.message : String(error), now: now() })
      }
      if (!(await held.held())) continue
      const info = ports.run(next)
      // it had got as far as asking: that stands
      if (!info.ended) await store.saveRun(next)
      else ended.push(await settle(item, info.outcome === 'done' ? next : ports.end(next, { state: 'stopped', reason: INTERRUPTED, now: now() })))
    }
    return ended
  }

  /** A new run of an item whose lock is held. Recorded before it starts, so a crash leaves it to be carried on. */
  const start = async (item: T, trigger: ScheduledTrigger, held: HeldLock): Promise<R> => {
    const { id, perDayUsd } = ports.item(item)
    const run = ports.create(item, { id: newId(), trigger, now: now() })
    if (perDayUsd !== undefined && (await spentToday(id)) >= perDayUsd) {
      const skipped = ports.end(run, { state: 'skipped', reason: 'the daily spending limit is used up', now: now() })
      await store.saveRun(skipped)
      return skipped
    }
    await store.saveRun(run)
    return advance(item, run, held)
  }

  const note = async (item: T, trigger: ScheduledTrigger, how: 'skipped' | 'missed', reason: string): Promise<R> => {
    const run = ports.end(ports.create(item, { id: newId(), trigger, now: now() }), { state: how, reason, now: now() })
    await store.saveRun(run)
    return run
  }

  const tickItem = async (id: string, held: HeldLock, done: R[]): Promise<void> => {
    let item = await load(id)
    if (item === undefined) return
    // runs left unfinished: a crash, or one waiting for a person (which may have expired)
    for (const open of await openRuns(id)) {
      const next = await advance(item, open, held)
      if (ports.run(next).ended) done.push(next)
    }
    item = await load(id)
    if (item === undefined) return
    const { on, rule, missed } = ports.item(item)
    if (!on) return state.delete(stateKey(id))
    const kept = await readState(id)
    if (!kept || kept.rule !== canonicalJson(rule)) return state.set(stateKey(id), freshState(ports.item(item)))
    const due = dueRun(rule, { since: kept.since, now: now(), missed })
    if (due.action === 'wait') return
    await state.set(stateKey(id), { ...kept, since: due.through })
    const trigger = due.late ? 'catch_up' : 'schedule'
    if (due.action === 'miss') done.push(await note(item, trigger, 'missed', 'the computer was not running at that time'))
    else if ((await openRuns(id)).length > 0) done.push(await note(item, trigger, 'skipped', 'the last run has not finished'))
    else done.push(await start(item, trigger, held))
  }

  const withItem = async <V>(id: string, work: (held: HeldLock) => Promise<V>): Promise<V | null> => {
    const held = await acquire(`runner-item_${id}`)
    if (!held) return null
    try {
      return await work(held)
    } finally {
      await held.release()
    }
  }

  const onRun = async (runId: string, work: (item: T, run: R, held: HeldLock) => Promise<R>): Promise<RunAnswer<R>> => {
    const found = await store.getRun(runId)
    if (found.status !== 'ok') return { ok: false, reason: 'there is no such run' }
    const id = ports.run(found.value).itemId
    const answer = await withItem<RunAnswer<R>>(id, async (held) => {
      const item = await load(id)
      // read again: it may have ended while the lock was taken
      const run = await store.getRun(runId)
      if (item === undefined || run.status !== 'ok') return { ok: false, reason: 'there is no such run' }
      if (ports.run(run.value).ended) return { ok: false, reason: 'that run is over' }
      return { ok: true, run: await work(item, run.value, held) }
    })
    return answer ?? { ok: false, reason: 'it is running just now' }
  }

  return {
    async whileHeld(itemId, task) {
      return (await withItem(itemId, async () => ({ value: await task() }))) ?? undefined
    },
    async tick() {
      const result: TickResult<R> = { active: false, runs: [], errors: [] }
      if (await paused()) return { ...result, paused: true }
      const runner = await acquire('runner')
      if (!runner) return result
      try {
        for (const item of (await store.list()).items) {
          const { id } = ports.item(item)
          // asked again for each item, so a pause holds during a long tick
          if (await paused()) return { ...result, active: true, paused: true }
          if (!(await runner.held())) break
          try {
            await withItem(id, (held) => tickItem(id, { held: async () => (await held.held()) && runner.held(), release: held.release }, result.runs))
          } catch (error) {
            result.errors.push({ itemId: id, reason: error instanceof Error ? error.message : String(error) })
          }
        }
        return { ...result, active: true }
      } finally {
        await runner.release()
      }
    },
    async recover(id) {
      const done = await withItem(id, async (held) => {
        const item = await load(id)
        return item === undefined ? [] : endInterrupted(item, held)
      })
      return done ?? []
    },
    async runNow(id, trigger = 'person') {
      const answer = await withItem<RunAnswer<R>>(id, async (held) => {
        const item = await load(id)
        if (item === undefined) return { ok: false, reason: 'there is no such item' }
        await endInterrupted(item, held)
        // what is left waits for a person
        if ((await openRuns(id)).length > 0) return { ok: false, reason: 'the last run has not finished' }
        return { ok: true, run: await start(item, trigger, held) }
      })
      return answer ?? { ok: false, reason: 'it is running just now' }
    },
    approve: (runId, approval) => onRun(runId, (item, run, held) => advance(item, run, held, approval)),
    discard: (runId) => onRun(runId, (item, run) => settle(item, ports.end(run, { state: 'stopped', reason: 'discarded', now: now() }), true)),
    setOn,
    async nextAt(id) {
      const item = await load(id)
      if (item === undefined) return undefined
      const { on, rule } = ports.item(item)
      if (!on) return undefined
      const kept = await readState(id)
      const since = kept && kept.rule === canonicalJson(rule) ? kept.since : now()
      return nextOccurrence(rule, now(), since) ?? undefined
    },
    async switchedOffReason(id) {
      const reason = await state.get(offKey(id))
      return typeof reason === 'string' ? reason : undefined
    },
    async pauseAll(pause) {
      if (pause) return state.set(PAUSED, true)
      // times that passed while paused are not caught up
      for (const item of (await store.list()).items) {
        const { id } = ports.item(item)
        const kept = await readState(id)
        if (kept) await state.set(stateKey(id), { ...kept, since: now() })
      }
      await state.delete(PAUSED)
    },
    paused,
  }
}

export interface StagedMemory extends Pick<MemoryAdapter, 'get' | 'set'> {
  commit(): Promise<void>
  drop(): Promise<void>
}

/** Writes are held under `id` until committed, so what a run records counts only if the run succeeds. Reads see the committed values. */
export function createStagedMemory(store: Pick<MemoryAdapter, 'get' | 'set' | 'delete'>, id: string): StagedMemory {
  const key = `staged:${id}`
  const staged = async () => ((await store.get(key)) ?? {}) as Record<string, unknown>
  return {
    get: (name) => store.get(name),
    set: async (name, value) => store.set(key, { ...(await staged()), [name]: value }),
    async commit() {
      for (const [name, value] of Object.entries(await staged())) await store.set(name, value)
      await store.delete(key)
    },
    drop: () => store.delete(key),
  }
}

export interface TickLoopOptions<T> {
  signal: AbortSignal
  onResult: (result: T) => void | Promise<void>
  /** A tick (or its report) that threw; the next one is still tried. */
  onError: (error: unknown) => void
  everyMs?: number
}

/** Calls `tick` now and then every `everyMs` after the last one ended, until `signal` is aborted. Ticks never overlap. */
export async function runTickLoop<T>(tick: () => Promise<T>, { signal, onResult, onError, everyMs = 30_000 }: TickLoopOptions<T>): Promise<void> {
  while (!signal.aborted) {
    try {
      await onResult(await tick())
    } catch (error) {
      onError(error)
    }
    if (signal.aborted) return
    await new Promise<void>((done) => {
      const finish = () => { clearTimeout(timer); signal.removeEventListener('abort', finish); done() }
      const timer = setTimeout(finish, everyMs)
      signal.addEventListener('abort', finish, { once: true })
    })
  }
}
