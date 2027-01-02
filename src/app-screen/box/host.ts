// The page's side of the box: a session that looks like any app session to the run controller, answered by the box. What the
// box sends back is made into plain strings before a screen sees it.
import type { AppEvent, AppJob, AppOutcome, AppSession } from '@buildaharness/runtime'
import { t } from '../messages'
import { createGuard, type GuardRules } from './guard'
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
  /** Called when a job starts. */
  onStart?: () => void
  readyMs?: number
}

const text = (v: unknown, max = 2000): string => (typeof v === 'string' ? v : v === undefined || v === null ? '' : JSON.stringify(v)).slice(0, max)
const list = (v: unknown): any[] => (Array.isArray(v) ? v.slice(0, 500) : [])

/** An event with every field a screen draws made into a string, or `undefined` for one that is not known. */
function safeEvent(raw: unknown): AppEvent | undefined {
  const e = raw as Record<string, any>
  if (e?.kind === 'count') return { kind: 'count', label: text(e.label, 200), done: Number(e.done) || 0, total: Number(e.total) || 0 } as AppEvent
  if (e?.kind === 'stage') return { kind: 'stage', label: text(e.label, 200) } as AppEvent
  if (e?.kind === 'note') return { kind: 'note', text: text(e.text), ...(['good', 'warn', 'bad'].includes(e.tone) ? { tone: e.tone } : {}) }
  if (e?.kind === 'stopped') return { kind: 'stopped' }
  if (e?.kind === 'failed') return { kind: 'failed', message: text(e.message), retryable: e.retryable === true, partial: e.partial === true }
  if (e?.kind !== 'decision' || !e.request) return undefined
  const d = e.request
  return {
    kind: 'decision',
    request: {
      ...d,
      id: text(d.id, 200),
      fingerprint: text(d.fingerprint, 200),
      summary: text(d.summary),
      ...(d.details === undefined ? {} : { details: text(d.details, 20_000) }),
      ...(d.items === undefined ? {} : { items: list(d.items).map((i) => ({ ...i, id: text(i?.id, 500), label: text(i?.label, 500) })) }),
      warnings: list(d.warnings).map((w) => text(w)),
      reversible: d.reversible === true,
      choices: list(d.choices).filter((c) => c?.id === 'approve' || c?.id === 'decline').map((c) => ({ id: c.id, label: text(c.label, 60) })),
    },
  }
}

export function openBox(port: Port, options: BoxOptions): Promise<BoxedApp> {
  const guard = createGuard(options.rules)
  const jobs = new Map<number, { event(e: AppEvent): void; done(outcome: unknown): void }>()
  let next = 0
  let busy = false
  const send = (m: ToBox): void => port.post(m)

  return new Promise((ready, failed) => {
    const timer = setTimeout(() => failed(new Error(t('boxFailed'))), options.readyMs ?? 15_000)

    port.listen((raw) => {
      const m = raw as FromBox
      if (m?.t === 'ready') { clearTimeout(timer); return ready(app) }
      if (m?.t === 'refused') { clearTimeout(timer); return failed(new Error(text(m.message))) }
      if (m?.t === 'event') { const e = safeEvent(m.event); if (e) jobs.get(m.job)?.event(e); return }
      if (m?.t === 'done') return jobs.get(m.job)?.done(m.outcome)
      if (m?.t === 'call') {
        void guard.call(String(m.method), m.args).then(
          (value) => send({ t: 'reply', id: m.id, ok: true, value }),
          (e: unknown) => {
            const cap = e as { capUsd?: unknown; spentUsd?: unknown; message?: unknown }
            const error: WireError = { message: e instanceof Error ? e.message : String(e), ...(typeof cap.capUsd === 'number' ? { cap: { capUsd: cap.capUsd, spentUsd: Number(cap.spentUsd) || 0 } } : {}) }
            send({ t: 'reply', id: m.id, ok: false, error })
          },
        )
      }
    })

    /** One job at a time, and moves only while the job that carries out a yes runs. */
    function job(action: string, approved: boolean, message: (id: number) => ToBox): AppJob<unknown> {
      const events: AppEvent[] = []
      const listeners = new Set<(e: AppEvent) => void>()
      const id = ++next
      const emit = (e: AppEvent): void => { events.push(e); for (const l of listeners) l(e) }
      const done = new Promise<AppOutcome<unknown>>((resolve) => {
        const failedWith = (why: string): void => {
          emit({ kind: 'failed', message: why, retryable: true, partial: false })
          resolve({ status: 'failed', message: why, retryable: true, partial: false, unread: [] })
        }
        if (busy) return failedWith(t('alreadyRunning'))
        busy = true
        options.onStart?.()
        guard.allowMoves(approved)
        jobs.set(id, {
          event: emit,
          done(raw) {
            busy = false
            guard.allowMoves(false)
            jobs.delete(id)
            const o = raw as Record<string, any>
            if (o?.status === 'done') resolve({ status: 'done', result: o.result && typeof o.result === 'object' ? o.result : {}, stopRequested: o.stopRequested === true, unread: [] })
            else if (o?.status === 'stopped') resolve({ status: 'stopped', unread: [] })
            else resolve({ status: 'failed', message: text(o?.message) || t('couldNotFinish'), retryable: o?.retryable === true, partial: o?.partial === true, unread: [] })
          },
        })
        send(message(id))
      })
      return {
        id: String(id),
        action,
        subscribe(l) { for (const e of events) l(e); listeners.add(l); return () => void listeners.delete(l) },
        stop() {},
        done,
      }
    }

    const app: BoxedApp = {
      session: {
        start: ((action: string, input?: unknown) => job(action, false, (id) => ({ t: 'start', job: id, action, input }))) as AppSession['start'],
        resolve: (decision, answer) => job('resolve', answer.choice === 'approve', (id) => ({ t: 'resolve', job: id, id: decision, answer })),
      },
      records: () =>
        new Promise((resolve) => {
          const id = ++next
          jobs.set(id, { event() {}, done: (records) => { jobs.delete(id); resolve(records && typeof records === 'object' ? (records as Record<string, unknown>) : {}) } })
          send({ t: 'records', job: id })
        }),
    }

    const fs = options.rules().fs as unknown as Record<string, unknown>
    send({ t: 'init', design: options.design, folders: options.folders, dataDir: options.dataDir, fs: FS_METHODS.filter((name) => typeof fs[name] === 'function') })
  })
}
