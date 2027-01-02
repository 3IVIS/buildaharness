// What a routine did, in words: one line per run, and the status line over a routine. Pure, so the screen and the command line
// say the same. Step outputs are only read for what kind of thing happened, never shown here, except recipients the person typed.
import { messages } from '@buildaharness/runtime/i18n'
import { nextOccurrence } from '@buildaharness/runtime'
import { stepOutputText } from './step-cards.js'
import type { Routine, RoutineRun } from './model.js'

const english = {
  running: 'Running',
  waiting: 'Waiting for your approval',
  skipped: 'Skipped',
  missed: 'Missed',
  failed: 'Failed',
  discarded: 'You discarded it',
  stopped: 'Stopped',
  runLate: 'run late',
  test: 'Test, nothing sent',
  emailSent: 'Email sent to {to}',
  noChange: 'No change',
  notified: 'You were notified',
  noteSaved: 'Note saved',
  done: 'Done',
  off: 'Off',
  onPaused: 'On, but all routines are paused',
  on: 'On',
  manual: 'runs when you press Run now',
  next: 'next {when}',
  lastRun: 'last run {when}: {result}',
  notRun: 'not run yet',
}
const t = messages('aielia.routine-history', english)

const changedNo = (routine: Routine, run: RoutineRun): boolean =>
  run.steps.some((s) => s.state === 'done' && routine.steps.find((r) => r.id === s.stepId)?.type === 'changed_since_last' && stepOutputText(s.output ?? '') === 'no')

/** What happened, as a short phrase: "No change", "Email sent to sam@example.org", "Failed: the page answered HTTP 404". */
export function runHeadline(routine: Routine, run: RoutineRun): string {
  const why = run.reason ? `: ${run.reason}` : ''
  switch (run.state) {
    case 'queued':
    case 'running': return t('running')
    case 'waiting_for_approval': return t('waiting')
    case 'skipped': return `${t('skipped')}${why}`
    case 'missed': return `${t('missed')}${why}`
    case 'failed': return `${t('failed')}${why}`
    case 'stopped': return run.reason === 'discarded' ? t('discarded') : `${t('stopped')}${why}`
    case 'done': break
  }
  const late = run.trigger === 'catch_up' ? `, ${t('runLate')}` : ''
  const done = run.steps.filter((s) => s.state === 'done')
  const of = (type: Routine['steps'][number]['type']) => routine.steps.filter((r) => r.type === type && done.some((s) => s.stepId === r.id))
  if (run.trigger === 'test') return t('test')
  const sent = of('send_email').flatMap((s) => (s.type === 'send_email' ? s.to : []))
  if (sent.length) return `${t('emailSent', { to: sent.join(', ') })}${late}`
  if (changedNo(routine, run)) return `${t('noChange')}${late}`
  if (of('notify').length) return `${t('notified')}${late}`
  if (of('save_note').length) return `${t('noteSaved')}${late}`
  return `${t('done')}${late}`
}

export interface RoutineWhen {
  now: number
  /** The viewer's time zone and language; the host's own when absent. */
  timeZone?: string
  locale?: string
}

/** "Mon 07:00" within a week of now, "Mon 28 Dec 07:00" further away. */
export function shortWhen(at: number, { now, timeZone, locale }: RoutineWhen): string {
  const near = Math.abs(at - now) < 6 * 24 * 3_600_000
  return new Intl.DateTimeFormat(locale, {
    ...(timeZone && { timeZone }), weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', ...(!near && { day: 'numeric', month: 'short' }),
  }).format(at).replace(',', '')
}

export interface RoutineStatus extends RoutineWhen {
  /** The host runs schedules; elsewhere on and off mean nothing. */
  scheduled: boolean
  paused?: boolean
  /** The runner's next due time, when it knows one. */
  next?: number
}

/** "On · next Mon 07:00 · last run Mon 07:00: No change" */
export function routineStatusLine(routine: Routine, runs: readonly RoutineRun[], status: RoutineStatus): string {
  const last = runs.filter((r) => r.routineId === routine.id && r.trigger !== 'test').reduce<RoutineRun | undefined>((a, b) => (a && a.startedAt > b.startedAt ? a : b), undefined)
  const parts: string[] = []
  if (status.scheduled) {
    if (!routine.on) parts.push(t('off'))
    else if (status.paused) parts.push(t('onPaused'))
    else {
      parts.push(t('on'))
      const rule = routine.schedule.rule
      const next = status.next ?? (rule.kind === 'hours' ? null : nextOccurrence(rule, status.now))
      if (rule.kind === 'manual') parts.push(t('manual'))
      else if (next !== null && next !== undefined) parts.push(t('next', { when: shortWhen(next, status) }))
    }
  }
  parts.push(last ? t('lastRun', { when: shortWhen(last.startedAt, status), result: runHeadline(routine, last) }) : t('notRun'))
  const line = parts.join(' · ')
  return line.charAt(0).toUpperCase() + line.slice(1)
}
