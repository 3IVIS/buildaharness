// A reminder made into a routine: it says the reminder's words on a repeating schedule, at the reminder's own time (and weekday or day of
// the month). Made of the ordinary routine operations, so it is checked like any other routine and starts off. Pure.
import { messages } from '@buildaharness/runtime/i18n'
import { createRoutine, type Routine } from './model.js'
import { applyRoutineOperations } from './operations.js'

export type ReminderRepeat = 'daily' | 'weekdays' | 'weekly' | 'monthly'

const repeatsEnglish = {
  daily: 'Every day',
  weekdays: 'Every weekday',
  weekly: 'Every week',
  monthly: 'Every month',
}
const repeats = messages('aielia.reminder-repeats', repeatsEnglish)

export const REMINDER_REPEATS: ReadonlyArray<{ value: ReminderRepeat; label: string }> = [
  { value: 'daily', get label() { return repeats('daily') } },
  { value: 'weekdays', get label() { return repeats('weekdays') } },
  { value: 'weekly', get label() { return repeats('weekly') } },
  { value: 'monthly', get label() { return repeats('monthly') } },
]

/** `due` is read in the local time of the machine that runs this, which `zone` must name. */
export function routineFromReminder(o: { id: string; text: string; due: Date; repeat: ReminderRepeat; zone: string }): Routine {
  const text = o.text.trim()
  const time = `${String(o.due.getHours()).padStart(2, '0')}:${String(o.due.getMinutes()).padStart(2, '0')}`
  const at = { time, zone: o.zone }
  const rule =
    o.repeat === 'weekly' ? { kind: 'weekly' as const, weekday: o.due.getDay(), ...at }
      : o.repeat === 'monthly' ? { kind: 'monthly' as const, day: o.due.getDate(), ...at }
        : { kind: o.repeat, ...at }
  const made = applyRoutineOperations(createRoutine({ id: o.id, name: text.length > 60 ? `${text.slice(0, 59)}…` : text }), [
    { op: 'add_step', id: 'tell', step: { type: 'notify', title: 'Remind me', message: text, inputs: [] } },
    { op: 'set_schedule', schedule: { rule, missed: 'run_once' } },
  ])
  if (!made.ok) throw new Error(made.reasons.map((r) => r.reason).join('; '))
  return made.routine
}
