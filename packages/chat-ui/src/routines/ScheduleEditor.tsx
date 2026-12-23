import { useState } from 'react'
import { recurrenceWords, type RecurrenceRule } from '@buildaharness/runtime'
import type { Routine, RoutineOperation } from '@buildaharness/aielia'

type Kind = RecurrenceRule['kind']
const KINDS: [Kind, string][] = [['manual', 'By hand only'], ['once', 'Once'], ['hours', 'Every few hours'], ['daily', 'Every day'], ['weekdays', 'Monday to Friday'], ['weekly', 'Every week'], ['monthly', 'Every month']]
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const ZONED: ReadonlySet<Kind> = new Set(['once', 'daily', 'weekdays', 'weekly', 'monthly'])

interface Form {
  kind: Kind
  time: string
  zone: string
  date: string
  weekday: string
  day: string
  every: string
  missed: 'run_once' | 'skip'
  perRun: string
  perDay: string
  minutes: string
}

function formOf({ schedule, limits }: Routine): Form {
  const rule = schedule.rule as Partial<Record<'time' | 'zone' | 'date' | 'weekday' | 'day' | 'every', string | number>> & { kind: Kind }
  return {
    kind: rule.kind,
    time: String(rule.time ?? '09:00'),
    zone: String(rule.zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone),
    date: String(rule.date ?? ''),
    weekday: String(rule.weekday ?? 1),
    day: String(rule.day ?? 1),
    every: String(rule.every ?? 1),
    missed: schedule.missed,
    perRun: String(limits.perRunUsd ?? ''),
    perDay: String(limits.perDayUsd ?? ''),
    minutes: String(limits.runMinutes),
  }
}

function ruleOf(f: Form): RecurrenceRule {
  const zoned = { zone: f.zone.trim(), time: f.time }
  switch (f.kind) {
    case 'manual': return { kind: 'manual' }
    case 'hours': return { kind: 'hours', every: Number(f.every) }
    case 'once': return { kind: 'once', date: f.date, ...zoned }
    case 'weekly': return { kind: 'weekly', weekday: Number(f.weekday), ...zoned }
    case 'monthly': return { kind: 'monthly', day: Number(f.day), ...zoned }
    default: return { kind: f.kind, ...zoned }
  }
}

/** When the routine runs and what it may spend. Closed, it is one line. */
export function ScheduleEditor({ routine, onChange }: { routine: Routine; onChange: (ops: RoutineOperation[]) => void }): React.JSX.Element {
  const [form, setForm] = useState<Form | undefined>()
  const { limits, schedule } = routine
  const caps = `${limits.perRunUsd === undefined ? 'no cap' : `$${limits.perRunUsd}`} a run, ${limits.perDayUsd === undefined ? 'no cap' : `$${limits.perDayUsd}`} a day`

  if (!form) {
    return (
      <button type="button" className="write__link routine-schedule" aria-label="Schedule and limits" onClick={() => setForm(formOf(routine))}>
        {recurrenceWords(schedule.rule)} · {caps}
      </button>
    )
  }
  const put = <K extends keyof Form>(key: K, value: Form[K]): void => setForm({ ...form, [key]: value })
  const input = (key: 'time' | 'zone' | 'date' | 'day' | 'every' | 'perRun' | 'perDay' | 'minutes', label: string, type = 'text'): React.JSX.Element => (
    <label>{label}<input type={type} value={form[key]} onChange={(e) => put(key, e.target.value)} /></label>
  )
  const cap = (text: string): number | null => (text.trim() === '' ? null : Number(text))

  function save(event: React.FormEvent): void {
    event.preventDefault()
    const f = form!
    onChange([
      { op: 'set_schedule', schedule: { rule: ruleOf(f), missed: f.missed } },
      { op: 'set_limits', perRunUsd: cap(f.perRun), perDayUsd: cap(f.perDay), runMinutes: Number(f.minutes) },
    ])
    setForm(undefined)
  }

  return (
    <form className="write__form routine-card" aria-label="Schedule and limits" noValidate onSubmit={save} onKeyDown={(e) => { if (e.key === 'Escape') setForm(undefined) }}>
      <label>Runs
        <select value={form.kind} onChange={(e) => put('kind', e.target.value as Kind)}>
          {KINDS.map(([kind, label]) => <option key={kind} value={kind}>{label}</option>)}
        </select>
      </label>
      {form.kind === 'once' && input('date', 'Date', 'date')}
      {form.kind === 'weekly' && (
        <label>Day of the week
          <select value={form.weekday} onChange={(e) => put('weekday', e.target.value)}>
            {DAYS.map((day, i) => <option key={day} value={i}>{day}</option>)}
          </select>
        </label>
      )}
      {form.kind === 'monthly' && input('day', 'Day of the month (1 to 31)', 'number')}
      {form.kind === 'hours' && input('every', 'Hours between runs', 'number')}
      {ZONED.has(form.kind) && <>{input('time', 'Time', 'time')}{input('zone', 'Time zone')}</>}
      {form.kind !== 'manual' && (
        <label>If a run was missed
          <select value={form.missed} onChange={(e) => put('missed', e.target.value as Form['missed'])}>
            <option value="run_once">Run it once, late</option>
            <option value="skip">Skip it</option>
          </select>
        </label>
      )}
      {input('perRun', 'Spend cap per run, US dollars', 'number')}
      {input('perDay', 'Spend cap per day, US dollars', 'number')}
      {input('minutes', 'Longest run, minutes', 'number')}
      <button type="submit" className="plan-primary">Save schedule</button>
      <button type="button" className="write__link" onClick={() => setForm(undefined)}>Cancel</button>
    </form>
  )
}
