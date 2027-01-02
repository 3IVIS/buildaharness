import { t } from '../messages/routines'
import { useEffect, useRef } from 'react'
import { useDraft, KEEP_DRAFT } from '../shared-ui/drafts'
import { recurrenceFields, recurrenceWords, ruleFromFields, type RecurrenceFields, type RecurrenceRule } from '@buildaharness/runtime'
import type { Routine, RoutineOperation } from '@buildaharness/aielia'

type Kind = RecurrenceRule['kind']
const kinds = (): [Kind, string][] => [['manual', t('kindManual')], ['once', t('kindOnce')], ['hours', t('kindHours')], ['daily', t('kindDaily')], ['weekdays', t('kindWeekdays')], ['weekly', t('kindWeekly')], ['monthly', t('kindMonthly')]]
const weekdayNames = (): string[] => [t('sunday'), t('monday'), t('tuesday'), t('wednesday'), t('thursday'), t('friday'), t('saturday')]
const ZONED: ReadonlySet<Kind> = new Set(['once', 'daily', 'weekdays', 'weekly', 'monthly'])

interface Form extends RecurrenceFields {
  missed: 'run_once' | 'skip'
  perRun: string
  perDay: string
  minutes: string
}

function formOf({ schedule, limits }: Routine): Form {
  return {
    ...recurrenceFields(schedule.rule, Intl.DateTimeFormat().resolvedOptions().timeZone),
    missed: schedule.missed,
    perRun: String(limits.perRunUsd ?? ''),
    perDay: String(limits.perDayUsd ?? ''),
    minutes: String(limits.runMinutes),
  }
}

/** When the routine runs and what it may spend. Closed, it is one line. Without `onChange` it is only read. */
export function ScheduleEditor({ routine, onChange, onCancel, wanted, onOpened }: { routine: Routine; onChange?: (ops: RoutineOperation[]) => unknown; /** The form was left without saving. */ onCancel?: () => void; /** Open the form, with the keyboard in it. */ wanted?: boolean; onOpened?: () => void }): React.JSX.Element {
  // the open form is kept, with what was typed, until it is saved or cancelled
  const kept = useDraft<{ typed: Form; from: Form } | null>(`routines:${routine.id}:schedule`, null)
  const form = onChange ? kept.value?.typed : undefined
  const setForm = (next: Form | undefined): void => (next ? kept.set({ typed: next, from: kept.value?.from ?? formOf(routine) }) : kept.clear())
  const changed = !!kept.value && JSON.stringify(kept.value.from) !== JSON.stringify(formOf(routine))
  const { limits, schedule } = routine
  // closing the form gives the keyboard back to the line that opened it
  const line = useRef<HTMLButtonElement>(null)
  const left = useRef(false)
  useEffect(() => {
    if (form || !left.current) return
    left.current = false
    line.current?.focus()
  }, [form])
  const close = (): void => { left.current = true; setForm(undefined); onCancel?.() }
  // opening it replaces the line that was pressed, so the keyboard goes to the first field
  const first = useRef<HTMLSelectElement>(null)
  const opened = useRef(false)
  useEffect(() => {
    if (!form || !opened.current) return
    opened.current = false
    first.current?.focus()
  }, [form])
  useEffect(() => {
    if (!wanted) return
    if (form) first.current?.focus()
    else { opened.current = true; setForm(formOf(routine)) }
    onOpened?.()
  }, [wanted]) // eslint-disable-line react-hooks/exhaustive-deps -- only a new request opens it
  const caps = `${t('capARun', { amount: limits.perRunUsd === undefined ? t('capNone') : `$${limits.perRunUsd.toFixed(2)}` })}, ${t('capADay', { amount: limits.perDayUsd === undefined ? t('capNone') : `$${limits.perDayUsd.toFixed(2)}` })}`

  if (!onChange) return <p className="routine-schedule">{recurrenceWords(schedule.rule)} · {caps}</p>

  if (!form) {
    return (
      <button ref={line} type="button" className="routine-plain routine-schedule" aria-label={t('scheduleAndLimits')} onClick={() => { opened.current = true; setForm(formOf(routine)) }}>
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
    const saved = onChange!([
      { op: 'set_schedule', schedule: { rule: ruleFromFields(f), missed: f.missed } },
      { op: 'set_limits', perRunUsd: cap(f.perRun), perDayUsd: cap(f.perDay), runMinutes: Number(f.minutes) },
    ])
    // a refused change leaves the form as typed
    left.current = true
    if (saved && typeof (saved as PromiseLike<unknown>).then === 'function') void (saved as PromiseLike<unknown>).then((r) => { if (r !== KEEP_DRAFT) kept.clear() })
    else kept.clear()
  }

  return (
    <form className="write__form routine-card" aria-label={t('scheduleAndLimits')} noValidate onSubmit={save} onKeyDown={(e) => { if (e.key === 'Escape') close() }}>
      <label>{t('runs')}
        <select ref={first} value={form.kind} onChange={(e) => put('kind', e.target.value as Kind)}>
          {kinds().map(([kind, label]) => <option key={kind} value={kind}>{label}</option>)}
        </select>
      </label>
      {form.kind === 'once' && input('date', t('dateField'), 'date')}
      {form.kind === 'weekly' && (
        <label>{t('dayOfTheWeek')}
          <select value={form.weekday} onChange={(e) => put('weekday', e.target.value)}>
            {weekdayNames().map((day, i) => <option key={day} value={i}>{day}</option>)}
          </select>
        </label>
      )}
      {form.kind === 'monthly' && input('day', t('dayOfMonth'), 'number')}
      {form.kind === 'hours' && input('every', t('hoursBetween'), 'number')}
      {ZONED.has(form.kind) && <>{input('time', t('time'), 'time')}{input('zone', t('timeZone'))}</>}
      {form.kind !== 'manual' && (
        <label>{t('ifARunWasMissed')}
          <select value={form.missed} onChange={(e) => put('missed', e.target.value as Form['missed'])}>
            <option value="run_once">{t('runItOnceLate')}</option>
            <option value="skip">{t('skipIt')}</option>
          </select>
        </label>
      )}
      {input('perRun', t('capPerRun'), 'number')}
      {input('perDay', t('capPerDay'), 'number')}
      {input('minutes', t('longestRun'), 'number')}
      {changed && <p className="write__muted" role="status">{t('theScheduleChangedAfterYou')}</p>}
      <button type="submit" className="plan-primary">{t('saveSchedule')}</button>
      <button type="button" className="write__link" onClick={close}>{t('cancel')}</button>
    </form>
  )
}
