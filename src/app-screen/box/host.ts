// The page's side of the box: a session that looks like any app session to the run controller, answered by the box. What the
// box sends back is made into plain strings before a screen sees it.
import { escapeFileName, type AppEvent, type AppJob, type AppOutcome, type AppSession } from '@buildaharness/runtime'
import { t } from '../messages'
import { createGuard, type Allowed, type GuardRules, type Move } from './guard'
import { FS_METHODS, type FromBox, type Port, type ToBox, type WireError } from './protocol'

export interface BoxedApp {
  session: Pick<AppSession, 'start' | 'resolve'>
  records(): Promise<Record<string, unknown>>
}

export interface BoxOptions {
  design: unknown
  folders: Record<string, string>
  dataDir: string
  /** Asked again at every request, so a new key or cap takes effect without a new box. */
  rules: () => GuardRules
  /** The most files one yes may move, and whether the app can put a move back. */
  maxMoves: number
  canUndo: boolean
  /** Called when a job starts. */
  onStart?: () => void
  readyMs?: number
}

const text = (v: unknown, max = 2000): string => (typeof v === 'string' ? v : v === undefined || v === null ? '' : JSON.stringify(v)).slice(0, max)

const EVENTS_PER_JOB = 2000
/** Anything as plain JSON data, or nothing: what cannot be written down is not passed on. */
const plain = (v: unknown): unknown => {
  try {
    const written = JSON.stringify(v)
    return written && written.length <= 2_000_000 ? (JSON.parse(written) as unknown) : undefined
  } catch { return undefined }
}
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** The kept answers, each an object of short plain values. */
function safeRecords(raw: unknown): Record<string, unknown> {
  const all = plain(raw)
  if (!isObject(all)) return {}
  return Object.fromEntries(Object.entries(all).slice(0, 500).filter(([, r]) => isObject(r)).map(([file, r]) => [
    text(file, 500),
    Object.fromEntries(Object.entries(r as Record<string, unknown>).slice(0, 30).map(([k, v]) => [text(k, 100), typeof v === 'boolean' || typeof v === 'number' ? v : text(v)])),
  ]))
}

/** The moves of a proposal, or `undefined` unless every one stays inside the person's folders and no file appears twice. */
function movesOf(raw: unknown, options: BoxOptions): Move[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > options.maxMoves) return undefined
  const roots = Object.values(options.folders)
  const ok = (p: unknown): p is string => typeof p === 'string' && p.length <= 400 && roots.some((r) => p.startsWith(`${r}/`)) && !p.split('/').slice(1).some((part) => part === '' || part === '.' || part === '..')
  const moves: Move[] = []
  const seen = new Set<string>()
  for (const m of raw as { from?: unknown; to?: unknown }[]) {
    if (!ok(m?.from) || !ok(m?.to) || seen.has(m.from) || seen.has(m.to) || m.from === m.to) return undefined
    seen.add(m.from).add(m.to)
    moves.push({ from: m.from, to: m.to })
  }
  return moves
}

/**
 * The question a person answers. Only the id and fingerprint come from the box: the page writes the heading, the list (from the
 * very moves it will allow) and both buttons.
 */
function question(d: Record<string, unknown>, moves: Move[], options: BoxOptions): AppEvent {
  const roots = Object.values(options.folders)
  const base = roots.length === 1 ? roots[0]! : roots[0]!.slice(0, roots[0]!.lastIndexOf('/'))
  const shown = (p: string): string => escapeFileName(p.slice(base.length + 1))
  return {
    kind: 'decision',
    request: {
      id: text(d.id, 200),
      fingerprint: text(d.fingerprint, 200),
      summary: t('moveQuestion', { count: moves.length }),
      items: moves.map((m) => ({ id: m.from, label: `${shown(m.from)} → ${shown(m.to)}` })),
      warnings: [],
      reversible: options.canUndo,
      choices: [{ id: 'approve', label: t('approveMoves') }, { id: 'decline', label: t('declineMoves') }],
    },
  }
}

/** A progress event with every field a screen draws made into a string, or `undefined` for one that is not known. */
function safeEvent(e: Record<string, any>): AppEvent | undefined {
  if (e?.kind === 'count') return { kind: 'count', label: text(e.label, 200), done: Number(e.done) || 0, total: Number(e.total) || 0 } as AppEvent
  if (e?.kind === 'stage') return { kind: 'stage', label: text(e.label, 200) } as AppEvent
  if (e?.kind === 'note') return { kind: 'note', text: text(e.text), ...(['good', 'warn', 'bad'].includes(e.tone) ? { tone: e.tone } : {}) }
  if (e?.kind === 'stopped') return { kind: 'stopped' }
  if (e?.kind === 'failed') return { kind: 'failed', message: text(e.message), retryable: e.retryable === true, partial: e.partial === true }
  return undefined
}

interface Job {
  event(e: Record<string, any>): void
  done(outcome: unknown): void
  stop(): void
}

export function openBox(makePort: () => Port, options: BoxOptions): Promise<BoxedApp> {
  const guard = createGuard(options.rules)
  const jobs = new Map<number, Job>()
  const records = new Map<number, (r: Record<string, unknown>) => void>()
  /** The moves of the question on screen. One question at a time, and a box cannot reword it once shown. */
  const asked = new Map<string, Move[]>()
  let next = 0
  let busy = false
  let port: Port
  const send = (m: ToBox): void => port.post(m)

  function boot(): Promise<void> {
    const mine = makePort()
    port = mine
    return new Promise((ready, failed) => {
      const timer = setTimeout(() => failed(new Error(t('boxFailed'))), options.readyMs ?? 15_000)
      mine.listen((raw) => {
        const m = raw as FromBox
        if (mine !== port) return
        if (m?.t === 'ready') { clearTimeout(timer); return ready() }
        if (m?.t === 'refused') { clearTimeout(timer); return failed(new Error(text(m.message))) }
        if (m?.t === 'event') return jobs.get(m.job)?.event(m.event as Record<string, any>)
        if (m?.t === 'done') return records.has(m.job) ? records.get(m.job)!(safeRecords(m.outcome)) : jobs.get(m.job)?.done(m.outcome)
        if (m?.t === 'call') {
          void guard.call(String(m.method), m.args).then(
            (value) => mine.post({ t: 'reply', id: m.id, ok: true, value }),
            (e: unknown) => {
              const cap = e as { capUsd?: unknown; spentUsd?: unknown }
              // a provider's error may quote the end of the key
              const message = (e instanceof Error ? e.message : String(e)).replace(/sk-[\w*.-]{4,}/g, 'sk-…')
              const error: WireError = { message, ...(typeof cap.capUsd === 'number' ? { cap: { capUsd: cap.capUsd, spentUsd: Number(cap.spentUsd) || 0 } } : {}) }
              mine.post({ t: 'reply', id: m.id, ok: false, error })
            },
          )
        }
      })
      const fs = options.rules().fs as unknown as Record<string, unknown>
      send({ t: 'init', design: options.design, folders: options.folders, dataDir: options.dataDir, fs: FS_METHODS.filter((name) => typeof fs[name] === 'function') })
    })
  }

  /** Throws the box away, whatever it is doing, and starts a clean one. */
  function restart(): void {
    port.close?.()
    for (const job of [...jobs.values()]) job.stop()
    for (const answer of [...records.values()]) answer({})
    asked.clear()
    void boot().catch(() => undefined)
  }

  /** One job at a time. What it may do is settled by what the person pressed. */
  function job(action: string, allowed: Allowed, message: (id: number) => ToBox): AppJob<unknown> {
    const events: AppEvent[] = []
    const listeners = new Set<(e: AppEvent) => void>()
    const id = ++next
    let count = 0
    let unreadable = false
    const emit = (e: AppEvent): void => { events.push(e); for (const l of listeners) l(e) }
    let stop = (): void => {}
    const done = new Promise<AppOutcome<unknown>>((resolve) => {
      const failedWith = (why: string): void => {
        emit({ kind: 'failed', message: why, retryable: true, partial: false })
        resolve({ status: 'failed', message: why, retryable: true, partial: false, unread: [] })
      }
      if (busy) return failedWith(t('alreadyRunning'))
      busy = true
      options.onStart?.()
      guard.open(allowed)
      const end = (): void => { busy = false; guard.close(); jobs.delete(id) }
      const running: Job = {
        event(raw) {
          if (++count > EVENTS_PER_JOB) return
          if (raw?.kind !== 'decision') { const e = safeEvent(raw); if (e) emit(e); return }
          const d = (isObject(raw.request) ? raw.request : {}) as Record<string, unknown>
          const moves = movesOf(d.moves, options)
          if (!moves || asked.size > 0) { unreadable ||= !moves; return }
          asked.set(text(d.id, 200), moves)
          emit(question(d, moves, options))
        },
        done(raw) {
          end()
          if (unreadable) return failedWith(t('badApproval'))
          const o = raw as Record<string, any>
          const result = plain(o?.result)
          if (o?.status === 'done') resolve({ status: 'done', result: isObject(result) ? result : {}, stopRequested: o.stopRequested === true, unread: [] })
          else if (o?.status === 'stopped') resolve({ status: 'stopped', unread: [] })
          else resolve({ status: 'failed', message: text(o?.message) || t('couldNotFinish'), retryable: o?.retryable === true, partial: o?.partial === true, unread: [] })
        },
        stop() {
          end()
          emit({ kind: 'stopped' })
          resolve({ status: 'stopped', unread: [] })
        },
      }
      jobs.set(id, running)
      stop = () => { if (jobs.has(id)) restart() }
      send(message(id))
    })
    return {
      id: String(id),
      action,
      subscribe(l) { for (const e of events) l(e); listeners.add(l); return () => void listeners.delete(l) },
      stop: () => stop(),
      done,
    }
  }

  const app: BoxedApp = {
    session: {
      start: ((action: string, input?: unknown) => job(action, { model: true }, (id) => ({ t: 'start', job: id, action, input }))) as AppSession['start'],
      resolve: (decision, answer) => {
        const moves = answer.choice === 'approve' ? asked.get(decision) : undefined
        if (!busy) asked.delete(decision)
        return job('resolve', { moves }, (id) => ({ t: 'resolve', job: id, id: decision, answer }))
      },
    },
    records: () =>
      new Promise((resolve) => {
        const id = ++next
        const answer = (r: Record<string, unknown>): void => { clearTimeout(timer); records.delete(id); resolve(r) }
        const timer = setTimeout(() => answer({}), 10_000)
        records.set(id, answer)
        send({ t: 'records', job: id })
      }),
  }

  return boot().then(() => app)
}
