// A job with progress and stop (README.md, "Job"). Soft stop: end at the next step boundary. Hard stop: also abort the
// signal and, by default, end the wait at once.
import type { ProgressEvent } from '../progress'
import { raceAbort, TurnAbortedError } from '../stop'
import type { ActivityLog, JobEnd } from './activity-log'
import type { SettingsStore } from './settings-store'
import type { ResultTone } from './work-progress'

/** `step` is the index in a checklist, for surfaces that show one. */
export type JobProgress = ProgressEvent & { step?: number }

export type JobEvent =
  | JobProgress
  | { kind: 'text'; chunk: string }
  | { kind: 'note'; text: string; tone?: ResultTone }
  | { kind: 'stop'; how: 'soft' | 'hard' }
  | { kind: 'end'; outcome: JobEnd }

export interface JobContext {
  /** Aborted by a hard stop. */
  signal: AbortSignal
  /** A soft or a hard stop was asked for. */
  shouldStop(): boolean
  /** Throws TurnAbortedError once a stop was asked for. */
  checkpoint(): void
  progress(p: JobProgress): void
  note(text: string, tone?: ResultTone): void
  text(chunk: string): void
}

export type JobOutcome<R> =
  & ({ status: 'done'; value: R; stopRequested: boolean } | { status: 'stopped' } | { status: 'failed'; error: unknown })
  & { ms: number; usd: number; calls: number }

export interface Job<R> {
  readonly id: string
  readonly kind: string
  /** The latest progress is replayed first, and the end if it has ended. */
  subscribe(listener: (e: JobEvent) => void): () => void
  stop(how: 'soft' | 'hard'): void
  /** Never rejects. */
  readonly done: Promise<JobOutcome<R>>
  /** Resolves once the activity record and the marker are written, or have failed. */
  readonly recorded: Promise<void>
}

export interface InterruptedJob { kind: string; label?: string; startedAt: string }

export interface JobRunner {
  start<R>(kind: string, work: (ctx: JobContext) => Promise<R>, opts?: { label?: string; onHardStop?: 'abandon' | 'wait' }): Job<R>
  /** The oldest job that was started and never ended, and is not running here. */
  interrupted(): Promise<InterruptedJob | undefined>
  /** Forgets interrupted jobs, once the person has been told. */
  clearInterrupted(): Promise<void>
}

type Markers = Record<string, InterruptedJob>

const isStop = (e: unknown): boolean => e instanceof Error && (e.name === 'TurnAbortedError' || e.name === 'StoppedError')

export function createJobRunner(o: {
  clock?: () => number
  spend?: { snapshot(): { usd: number; calls: number } }
  activity?: ActivityLog
  pending?: { store: SettingsStore; key: string }
} = {}): JobRunner {
  const clock = o.clock ?? Date.now
  const running = new Set<string>()
  let queue: Promise<void> = Promise.resolve()

  async function markers(): Promise<Markers> {
    const raw = await o.pending!.store.getSetting(o.pending!.key)
    // A bare string is a marker written before jobs had ids.
    if (typeof raw === 'string') return raw ? { earlier: { kind: 'other', label: raw, startedAt: '' } } : {}
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {}
    return Object.fromEntries(Object.entries(raw as Markers).filter(([, m]) => typeof m?.kind === 'string' && typeof m.startedAt === 'string'))
  }
  function updateMarkers(change: (m: Markers) => void): Promise<void> {
    if (!o.pending) return Promise.resolve()
    queue = queue.then(async () => {
      const all = await markers()
      change(all)
      await o.pending!.store.setSetting(o.pending!.key, all)
    }).catch(() => undefined)
    return queue
  }
  const spent = (): { usd: number; calls: number } => {
    try {
      const s = o.spend?.snapshot()
      return { usd: s?.usd ?? 0, calls: s?.calls ?? 0 }
    } catch {
      return { usd: 0, calls: 0 }
    }
  }

  return {
    start<R>(kind: string, work: (ctx: JobContext) => Promise<R>, opts: { label?: string; onHardStop?: 'abandon' | 'wait' } = {}): Job<R> {
      const id = globalThis.crypto.randomUUID()
      const controller = new AbortController()
      const listeners = new Set<(e: JobEvent) => void>()
      const startedAt = clock()
      const before = spent()
      let stopAsked: 'soft' | 'hard' | undefined
      let ended: JobEnd | undefined
      let latest: JobProgress | undefined

      const tell = (listener: (e: JobEvent) => void, e: JobEvent): void => {
        try {
          // A listener's failure, thrown or rejected, is its own business.
          void Promise.resolve(listener(e) as unknown).catch(() => undefined)
        } catch { /* ignored */ }
      }
      const emit = (e: JobEvent): void => {
        // Work that was abandoned may still report: nothing after the end is passed on.
        if (ended && e.kind !== 'end') return
        if (e.kind === 'count' || e.kind === 'stage') latest = e
        for (const listener of [...listeners]) tell(listener, e)
      }
      const ctx: JobContext = {
        signal: controller.signal,
        shouldStop: () => stopAsked !== undefined,
        checkpoint: () => { if (stopAsked) throw new TurnAbortedError() },
        progress: emit,
        note: (text, tone) => emit({ kind: 'note', text, ...(tone ? { tone } : {}) }),
        text: (chunk) => emit({ kind: 'text', chunk }),
      }

      running.add(id)
      const marked = updateMarkers((m) => { m[id] = { kind, startedAt: new Date(startedAt).toISOString(), ...(opts.label ? { label: opts.label } : {}) } })
      let recordedNow: () => void
      const recorded = new Promise<void>((resolve) => { recordedNow = resolve })

      const run = async (): Promise<JobOutcome<R>> => {
        let result: { status: 'done'; value: R; stopRequested: boolean } | { status: 'stopped' } | { status: 'failed'; error: unknown }
        try {
          await Promise.resolve() // a stop asked for right after start() means the work never begins
          ctx.checkpoint()
          const pending = (async () => work(ctx))()
          const value = opts.onHardStop === 'wait' ? await pending : await raceAbort(pending, controller.signal)
          result = { status: 'done', value, stopRequested: stopAsked !== undefined }
        } catch (error) {
          const aborted = controller.signal.aborted && (error as { name?: unknown } | null)?.name === 'AbortError'
          result = isStop(error) || aborted ? { status: 'stopped' } : { status: 'failed', error }
        }
        const after = spent()
        const cost = { ms: clock() - startedAt, usd: Math.max(0, after.usd - before.usd), calls: Math.max(0, after.calls - before.calls) }
        ended = result.status
        running.delete(id)
        // Only the kind, the end, the time and the cost: never the label or an error's words.
        const logged = (async () => o.activity?.record({ at: new Date(startedAt).toISOString(), kind, outcome: result.status, ...cost }))().catch(() => undefined)
        void Promise.all([logged, marked.then(() => updateMarkers((m) => { delete m[id] }))]).then(() => recordedNow())
        emit({ kind: 'end', outcome: result.status })
        listeners.clear()
        return { ...result, ...cost }
      }

      return {
        id,
        kind,
        done: run(),
        recorded,
        subscribe(listener) {
          if (latest) tell(listener, latest)
          if (ended) {
            tell(listener, { kind: 'end', outcome: ended })
            return () => undefined
          }
          if (stopAsked) tell(listener, { kind: 'stop', how: stopAsked })
          listeners.add(listener)
          return () => { listeners.delete(listener) }
        },
        stop(how) {
          if (ended || stopAsked === 'hard' || stopAsked === how) return
          stopAsked = how
          emit({ kind: 'stop', how })
          if (how === 'hard') controller.abort()
        },
      }
    },
    async interrupted() {
      if (!o.pending) return undefined
      await queue
      const all = await markers().catch((): Markers => ({}))
      return Object.entries(all).filter(([id]) => !running.has(id)).map(([, m]) => m).sort((a, b) => a.startedAt.localeCompare(b.startedAt))[0]
    },
    clearInterrupted: () => updateMarkers((m) => { for (const id of Object.keys(m)) if (!running.has(id)) delete m[id] }),
  }
}
